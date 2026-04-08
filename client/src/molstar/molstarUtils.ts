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
  for (const arr of ["x","y","z","occupancy","B_iso_or_equiv"]) {
    console.log(`  conformation.${arr}[0] =`, conformation[arr]?.[0] ?? "MISSING");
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

// ----- safe column reader -----------------------------------------------

/**
 * Safely read value(i) from a molstar Column, trying multiple possible field
 * names in order.  Returns fallback if none are found or all throw.
 */
function col<T>(store: any, names: string[], i: number, fallback: T): T {
  for (const name of names) {
    try {
      const v = store[name]?.value(i);
      if (v !== undefined && v !== null) return v as T;
    } catch {
      /* try next */
    }
  }
  return fallback;
}


// ----- main extractor function -----------------------------------------------

/**
 * Extracts atoms with rich metadata and intra-unit bonds from a molstar Structure.
 *
 * Confirmed working paths in molstar 5.x (1UBQ.cif):
 *
 *   COORDINATES
 *   model.atomicConformation.x/y/z[i]
 *
 *   ATOM-LEVEL  (hierarchy.atoms, all via .value(rowIndex))
 *   type_symbol          → element symbol      "C"
 *   label_atom_id        → atom name           "CA"
 *   B_iso_or_equiv       → B-factor            12.40
 *   occupancy            → occupancy           1.00
 *
 *   SEGMENT MAPS  (hierarchy.___AtomSegments.index[atomIndex])
 *   residueAtomSegments  → maps atom i → residue index
 *   chainAtomSegments    → maps atom i → chain index
 *
 *   RESIDUE-LEVEL  (hierarchy.residues, via .value(residueIndex))
 *   label_comp_id        → residue name        "LEU"   (primary)
 *   auth_comp_id         → residue name        "LEU"   (fallback)
 *   label_seq_id         → seq number          50      (primary)
 *   auth_seq_id          → seq number          50      (fallback)
 *
 *   CHAIN-LEVEL  (hierarchy.chains, via .value(chainIndex))
 *   label_asym_id        → chain ID            "A"     (primary)
 *   auth_asym_id         → chain ID            "A"     (fallback)
 *
 * NOTE: Call debugHierarchy(model) once to confirm these paths for your
 * specific molstar version and file format, then remove the debug call.
 */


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

  const atomToResidue = hierarchy.residueAtomSegments?.index as
    | ArrayLike<number>
    | undefined;
  const atomToChain = hierarchy.chainAtomSegments?.index as
    | ArrayLike<number>
    | undefined;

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

  const atoms: Atom[] = new Array(atomCount);

  for (let i = 0; i < atomCount; i++) {
    const residueIndex = atomToResidue ? atomToResidue[i] : -1;
    const chainIndex = atomToChain ? atomToChain[i] : -1;

    // ----- Atom-level fields --------------------------------------------------
    // type_symbol
    const element: string = hierarchy.atoms.type_symbol.value(i) as string;

    // label_atom_id: atom name like "CA", "N", "O"
    const atomName: string = col<string>(
      hierarchy.atoms,
      ["label_atom_id", "auth_atom_id"],
      i,
      "?",
    );

    // B-factor: B_iso_or_equiv (may be absent in GRO/XYZ formats)
    const bFactor: number = col<number>(
      hierarchy.atoms,
      ["B_iso_or_equiv"],
      i,
      0,
    );

    // Occupancy (may be absent in some formats)
    const occupancy: number = col<number>(hierarchy.atoms, ["occupancy"], i, 1);

    // ----- Residue-level fields (via residueAtomSegments) ----------------------
    // Residue 3-letter name: try label first, auth second
    const residueName: string =
      residueIndex >= 0
        ? col<string>(
            hierarchy.residues,
            ["label_comp_id", "auth_comp_id"],
            residueIndex,
            "UNK",
          )
        : "UNK";
    // console.log("here");

    // Residue sequence number: try label_seq_id first, auth_seq_id second
    const residueSeq: number =
      residueIndex >= 0
        ? col<number>(
            hierarchy.residues,
            ["label_seq_id", "auth_seq_id"],
            residueIndex,
            0,
          )
        : 0;

    // ----- Chain-level fields (via chainAtomSegments) ----------------------
    // Chain ID: try label_asym_id first, auth_asym_id second
    const chainId: string =
      chainIndex >= 0
        ? col<string>(
            hierarchy.chains,
            ["label_asym_id", "auth_asym_id"],
            chainIndex,
            "UNK",
          )
        : "UNK";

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
