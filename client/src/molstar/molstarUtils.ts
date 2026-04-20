export type Bond = { a: number; b: number };

export type Atom = {
  // Coordinates
  x: number;
  y: number;
  z: number;
  // Per-atom columns (hierarchy.atoms)
  element: string; // type_symbol          e.g. "C"
  atomName: string; // label_atom_id         e.g. "CA"
  residueName: string; // label_comp_id         e.g. "LEU"  ← on atoms, not residues
  // Per-residue columns (hierarchy.residues, indexed via residueAtomSegments)
  residueSeq: number; // label_seq_id / auth_seq_id  e.g. 50
  // Per-chain columns (hierarchy.chains, indexed via chainAtomSegments)
  chainId: string; // label_asym_id         e.g. "A"
  // Conformation arrays (model.atomicConformation — direct Float32Array, not .value())
  bFactor: number | null; // B_iso_or_equiv   null when absent (GRO, XYZ)
  occupancy: number | null; // occupancy        null when absent
};

// ----- file format helpers --------------------------------------------------
export function getFileExtension(filename: string): string | undefined {
  return filename.split(".").pop()?.toLowerCase();
}

export function getTopologyFormat(ext?: string) {
  switch (ext) {
    case "pdb":
      return "pdb";
    case "cif":
    case "mmcif":
      return "mmcif";
    case "gro":
      return "gro";
    case "xyz":
      return "xyz";
    case "mol":
      return "mol";
    case "sdf":
      return "sdf";
    case "mol2":
      return "mol2";
    default:
      throw new Error(`Unsupported format: ${ext}`);
  }
}

export function getCoordinateFormat(ext?: string) {
  switch (ext) {
    case "xtc":
      return "xtc";
    case "dcd":
      return "dcd";
    case "trr":
      return "trr";
    case "nc":
    case "nctraj":
      return "nctraj";
    default:
      throw new Error(`Unsupported trajectory format: ${ext}`);
  }
}

export function isTrajectoryFormat(ext?: string): boolean {
  return ext === "xtc" || ext === "dcd" || ext === "trr" || ext === "nc" || ext === "nctraj";
}

export function isBinaryFormat(ext?: string) {
  switch (ext) {
    case "dcd":
    case "xtc":
    case "trr":
    case "nc":
    case "nctraj":
      return true;
    default:
      return false;
  }
}

// -----hierarchy debug (call once after loading to validate paths) -----------------

/**
 * Call this ONCE right after parsing to log the real hierarchy structure.
 * Check the console output to confirm every field path used in extractAtomsAndBonds.
 * Remove the call once paths are confirmed.
 */
export function debugHierarchy(model: any): void {
  const hierarchy = model.atomicHierarchy;
  const conformation = model.atomicConformation;

  console.group("[molstar debug] model.atomicConformation keys:");
  console.log(Object.keys(conformation));
  console.groupEnd();

  console.group("[molstar debug] model.atomicHierarchy top-level keys:");
  console.log(Object.keys(hierarchy));
  console.groupEnd();

  console.group("[molstar debug] hierarchy.atoms keys:");
  console.log(Object.keys(hierarchy.atoms));
  console.groupEnd();

  console.group("[molstar debug] hierarchy.residues keys:");
  console.log(Object.keys(hierarchy.residues));
  console.groupEnd();

  console.group("[molstar debug] hierarchy.chains keys:");
  console.log(Object.keys(hierarchy.chains));
  console.groupEnd();

  // Probe segment maps
  const segKeys = [
    "residueAtomSegments",
    "chainAtomSegments",
    "residueChainSegments",
    "entityChainSegments",
  ];
  for (const k of segKeys) {
    if (hierarchy[k]) {
      console.log(
        `[molstar debug] hierarchy.${k} exists, keys:`,
        Object.keys(hierarchy[k]),
      );
    } else {
      console.warn(`[molstar debug] hierarchy.${k} -> MISSING`);
    }
  }

  // Sample row 0 for each column we want to use
  const atomCols = [
    "type_symbol",
    "label_atom_id",
    "B_iso_or_equiv",
    "occupancy",
  ];
  const resCols = [
    "label_comp_id",
    "auth_comp_id",
    "label_seq_id",
    "auth_seq_id",
  ];
  const chainCols = ["label_asym_id", "auth_asym_id"];

  for (const col of atomCols) {
    try {
      console.log(
        `  atoms.${col}.value(0) =`,
        hierarchy.atoms[col]?.value(0) ?? "MISSING",
      );
    } catch (e) {
      console.warn(`  atoms.${col} ERROR:`, e);
    }
  }
  for (const col of resCols) {
    try {
      console.log(
        `  residues.${col}.value(0) =`,
        hierarchy.residues[col]?.value(0) ?? "MISSING",
      );
    } catch (e) {
      console.warn(`  residues.${col} ERROR:`, e);
    }
  }
  for (const col of chainCols) {
    try {
      console.log(
        `  chains.${col}.value(0) =`,
        hierarchy.chains[col]?.value(0) ?? "MISSING",
      );
    } catch (e) {
      console.warn(`  chains.${col} ERROR:`, e);
    }
  }

  // Probe conformation arrays (direct typed arrays, NOT .value())
  for (const arr of ["x", "y", "z", "occupancy", "B_iso_or_equiv"]) {
    console.log(
      `  conformation.${arr}[0] =`,
      conformation[arr]?.[0] ?? "MISSING",
    );
  }

  // Probe segment .index vs .offsets
  for (const seg of ["residueAtomSegments", "chainAtomSegments"]) {
    if (!hierarchy[seg]) continue;
    console.log(`  ${seg}.index[0] =`, hierarchy[seg].index?.[0] ?? "MISSING");
    console.log(
      `  ${seg}.offsets =`,
      hierarchy[seg].offsets
        ? "exists (length " + hierarchy[seg].offsets.length + ")"
        : "MISSING",
    );
  }
}

// ----- main extractor function -----------------------------------------------

// ─── extractAtomsAndBonds ─────────────────────────────────────────────────────
//
// CONFIRMED paths from debug log (1UBQ.cif, molstar 5.7.0):
//
//   COORDINATES  (direct typed array — index directly, no .value())
//   model.atomicConformation.x[i]
//   model.atomicConformation.y[i]
//   model.atomicConformation.z[i]
//
//   PER-ATOM COLUMNS  (hierarchy.atoms, via .value(atomIndex))
//   type_symbol         → element symbol      "N", "C", "O"
//   label_atom_id       → atom name           "N", "CA", "CB"
//   label_comp_id       → residue name        "MET", "LEU"  ← ON ATOMS, not residues
//
//   SEGMENT MAPS  (typed arrays — index directly)
//   hierarchy.residueAtomSegments.index[i]  → residueIndex for atom i
//   hierarchy.chainAtomSegments.index[i]    → chainIndex for atom i
//
//   PER-RESIDUE COLUMNS  (hierarchy.residues, via .value(residueIndex))
//   label_seq_id / auth_seq_id  → sequence number  1, 2, 3 ...
//
//   PER-CHAIN COLUMNS  (hierarchy.chains, via .value(chainIndex))
//   label_asym_id / auth_asym_id → chain ID  "A", "B"
//
//   CONFORMATION SCALARS  (direct typed arrays — NOT .value())
//   model.atomicConformation.B_iso_or_equiv[i]  → B-factor   (absent → undefined)
//   model.atomicConformation.occupancy[i]        → occupancy  (absent → undefined)
//

export function extractAtomsAndBonds(structure: any): {
  atoms: Atom[];
  bonds: Bond[];
} {
  if (!structure?.model?.atomicHierarchy || !structure.units) {
    throw new Error(
      "extractAtomsAndBonds: Invalid Structure passed to extractor",
    );
  }

  const model = structure.model;
  const hierarchy = model.atomicHierarchy;
  const conformation = model.atomicConformation;

  const atomCount: number = hierarchy.atoms._rowCount;

  const atomToResidue: ArrayLike<number> = hierarchy.residueAtomSegments.index;
  const atomToChain: ArrayLike<number> = hierarchy.chainAtomSegments.index;

  if (!atomToResidue) {
    console.error(
      "[molstar] hierarchy.residueAtomSegments.index is missing — run debugHierarchy()",
    );
  }
  if (!atomToChain) {
    console.error(
      "[molstar] hierarchy.chainAtomSegments.index is missing — run debugHierarchy()",
    );
  }

  // Conformation arrays — direct Float32Array subscript
  // These are undefined for formats that don't store them (GRO, XYZ).
  const bFactorArr: ArrayLike<number> | undefined = conformation.B_iso_or_equiv;
  const occupancyArr: ArrayLike<number> | undefined = conformation.occupancy;

  const atoms: Atom[] = new Array(atomCount);

  for (let i = 0; i < atomCount; i++) {
    const residueIndex = atomToResidue[i];
    const chainIndex = atomToChain[i];

    // ----- Atom-level fields --------------------------------------------------
    // type_symbol
    const element: string = hierarchy.atoms.type_symbol.value(i) as string;

    // label_atom_id: atom name like "CA", "N", "O"
    const atomName: string = hierarchy.atoms.label_atom_id.value(i) as string;

    // ----- Residue-level fields (via residueAtomSegments) ----------------------
    // Residue 3-letter name: try label first, auth second
    const residueName: string =
      hierarchy.atoms.label_comp_id?.value(i) ??
      hierarchy.atoms.auth_comp_id?.value(i) ??
      "UNK";
    // console.log("here");

    // Residue sequence number: try label_seq_id first, auth_seq_id second
    const residueSeq: number =
      hierarchy.residues.label_seq_id?.value(residueIndex) ??
      hierarchy.residues.auth_seq_id?.value(residueIndex) ??
      0;

    // ----- Chain-level fields (via chainAtomSegments) ----------------------
    // Chain ID: try label_asym_id first, auth_asym_id second
    const chainId: string =
      hierarchy.chains.label_asym_id?.value(chainIndex) ??
      hierarchy.chains.auth_asym_id?.value(chainIndex) ??
      "?";

    // ----- Conformation scalars ------------------------------------------------
    const bFactor:   number | null = bFactorArr   != null ? bFactorArr[i]   : null;
    const occupancy: number | null = occupancyArr != null ? occupancyArr[i] : null;
    
    atoms[i] = {
      x: conformation.x[i],
      y: conformation.y[i],
      z: conformation.z[i],
      element,
      atomName,
      residueName,
      residueSeq,
      chainId,
      occupancy,
      bFactor,
    };
  }

  // ----- Bonds -------------------------------------------------------------------
  // Note: these are intra-unit bonds only.  Molstar does not currently provide a way to get inter-unit bonds.
  const bonds: Bond[] = [];

  for (const unit of structure.units) {
    if (!unit.bonds) continue;

    const { a, b } = unit.bonds;
    const elements = unit.elements;

    for (let i = 0; i < a.length; i++) {
      bonds.push({
        a: elements[a[i]],
        b: elements[b[i]],
      });
    }
  }
  console.log(
    `[molstar] extracted atoms: ${atoms.length}, bonds: ${bonds.length}`,
  );

  return { atoms, bonds };
}

export function atomsToFloat32(atoms: Atom[]): Float32Array {
  const arr = new Float32Array(atoms.length * 3);

  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    arr[i * 3] = a.x;
    arr[i * 3 + 1] = a.y;
    arr[i * 3 + 2] = a.z;
  }

  return arr;
}