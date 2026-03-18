export type Atom = {
  x: number;
  y: number;
  z: number;
  element: string;
};

export function getFileExtension(filename: string): string | undefined {
  return filename.split(".").pop()?.toLowerCase();
}

export function getTrajectoryFormat(ext?: string) {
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

export function extractAtoms(structure: any): Atom[] {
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

  return atoms;
}

