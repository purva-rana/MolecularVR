import fs from 'fs/promises'
import { parsePDB } from './pdbParser'

async function test() {
  const text = await fs.readFile('1UBQ.pdb', 'utf-8')
  const atoms = parsePDB(text)

  console.log('Atom count:', atoms.length)
  console.log('Sample:', atoms.slice(0, 5))
}

test()

// This file is for quick testing of utilities without running the full app.
// You can run it with `npx tsx src/utils/tester.ts`