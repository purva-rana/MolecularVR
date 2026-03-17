export type Atom = {
  x: number
  y: number
  z: number
  element: string
}

export function parsePDB(pdbText: string): Atom[] {
  const atoms: Atom[] = []

  const lines = pdbText.split('\n')

  for (const line of lines) {
    // Only process ATOM / HETATM records
    if (
      line.startsWith('ATOM') ||
      line.startsWith('HETATM')
    ) {
      const x = parseFloat(line.slice(30, 38))
      const y = parseFloat(line.slice(38, 46))
      const z = parseFloat(line.slice(46, 54))

    //   const element = line.slice(76, 78).trim()
    const element = line.slice(76, 78).trim() || line.slice(12, 14).trim()

      // Defensive check (important)
      if (!Number.isNaN(x) && !Number.isNaN(y) && !Number.isNaN(z)) {
        atoms.push({ x, y, z, element })
      }
    }
  }

  return atoms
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