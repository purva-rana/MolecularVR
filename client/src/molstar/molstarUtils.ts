export type Bond = { a: number; b: number };

export type Atom = {
  x: number;
  y: number;
  z: number;
  element: string;
};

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

export function extractAtoms(structure: any): { atoms: Atom[]; bonds: Bond[] } {
  const m = structure.obj!.data.model;
  const hierarchy = m.atomicHierarchy;
  const conf = m.atomicConformation;

  const atoms: Atom[] = [];

  for (let i = 0; i < hierarchy.atoms._rowCount; i++) {
    atoms.push({
      x: conf.x[i],
      y: conf.y[i],
      z: conf.z[i],
      element: hierarchy.atoms.type_symbol.value(i),
    });
  }

  const bonds = hierarchy.bonds ?? { _rowCount: 0 };  console.log("Bonds:", bonds);
  const bondData: Bond[] = [];
  
  if (hierarchy.bonds && hierarchy.bonds._rowCount > 0) {
  const bonds = hierarchy.bonds;

  for (let i = 0; i < bonds._rowCount; i++) {
    bondData.push({
      a: bonds.atomAIndex.value(i),
      b: bonds.atomBIndex.value(i),
    });
  }
} else {
  console.warn("No bonds found in structure");
}

  return {
    atoms,
    bonds: bondData,
  };
}

/* The above function is a more direct way to extract atoms and bonds from the structure object, without relying on the units and their bonds. It accesses the atomic hierarchy directly to get the atom positions and types, and then checks for the presence of bonds in the hierarchy to extract them if available. It should be more robust across different structures. */
export function extractAtomsAndBonds(structure: any) {

  const s = structure;

  if (!s || !s.model || !s.units) {
    throw new Error("Invalid Structure passed to extractor");
  }

  const model = s.model;
  const hierarchy = model.atomicHierarchy;
  const conformation = model.atomicConformation;

  const atoms: Atom[] = [];

  for (let i = 0; i < hierarchy.atoms._rowCount; i++) {
    atoms.push({
      x: conformation.x[i],
      y: conformation.y[i],
      z: conformation.z[i],
      element: hierarchy.atoms.type_symbol.value(i),
    });
  }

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
  console.log("Atoms:", atoms.length, "Bonds:", bonds.length);

  return { atoms, bonds };
}

export function atomsToFloat32(atoms: Atom[]): Float32Array {
  const arr = new Float32Array(atoms.length * 3)

  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i]
    arr[i * 3] = a.x
    arr[i * 3 + 1] = a.y
    arr[i * 3 + 2] = a.z
  }

  return arr
}
