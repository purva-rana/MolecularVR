/**
 * cartoon/ResidueSummary.ts
 *
 * Converts a flat Atom[] + per-residue SS array into a clean ResidueSummary[]
 * that the rest of the pipeline can work with.
 *
 * Responsibilities:
 *  - Detect molecule type per residue (protein / DNA / RNA / unknown)
 *    from the residue name so the renderer can dispatch correctly.
 *  - Group atoms into residues, extracting the backbone atoms needed
 *    for spline construction (Cα + O for protein, P for nucleic acids).
 *  - Zip the DSSP SS array with protein residues in chain/seq order.
 */

import * as THREE from "three";
import type { Atom } from "../../molstar/molstarUtils"; // adjust path to match your project
import type { ResidueSummary, SecondaryStructureCode, MoleculeType } from "../../shared/types";

// -- Residue-name lookup tables ---------------------------------------------------------------

/** Standard amino acid 3-letter codes. */
const AMINO_ACID_NAMES = new Set([
  "ALA", "ARG", "ASN", "ASP", "CYS", "GLN", "GLU", "GLY", "HIS",
  "ILE", "LEU", "LYS", "MET", "PHE", "PRO", "SER", "THR", "TRP",
  "TYR", "VAL",
  // Common non-standard / modified residues still treated as protein
  "MSE", "SEC", "PYL", "HID", "HIE", "HIP", "CYX",
]);

/** DNA nucleotide residue names (both short and long forms). */
const DNA_RESIDUE_NAMES = new Set(["DA", "DC", "DG", "DT", "DI"]);

/** RNA nucleotide residue names. */
const RNA_RESIDUE_NAMES = new Set(["A", "C", "G", "U", "I"]);

export function detectMoleculeType(residueName: string): MoleculeType {
  const name = residueName.trim().toUpperCase();
  if (AMINO_ACID_NAMES.has(name)) return "protein";
  if (DNA_RESIDUE_NAMES.has(name)) return "dna";
  if (RNA_RESIDUE_NAMES.has(name)) return "rna";
  return "unknown";
}

// -- Main builder -------------------------------------------------------------

/**
 * Build ResidueSummary[] from raw atoms and an optional DSSP SS array.
 *
 * ssPerResidue is indexed by protein-residue ordinal (DSSP output order),
 * which matches residues sorted by (chainId, residueSeq). Nucleic acids
 * always get ssCode = "C".
 *
 * @param atoms       Full atom list from MolstarParser.
 * @param ssPerResidue Per-protein-residue SS codes from DSSP, or null.
 */
export function buildResidueSummaries(
  atoms: Atom[],
  ssPerResidue: SecondaryStructureCode[] | null,
): ResidueSummary[] {
  // -- Step 1: group backbone atoms by (chainId, residueSeq) -----------------------
  interface ResidueAccumulator {
    chainId: string;
    seq: number;
    residueName: string;
    caPos: THREE.Vector3 | null; // protein backbone Cα
    oPos: THREE.Vector3 | null;  // protein backbone O (ribbon normal source)
    pPos: THREE.Vector3 | null;  // nucleic acid phosphorus
  }

  const residueMap = new Map<string, ResidueAccumulator>();

  for (const atom of atoms) {
    const { atomName, chainId, residueSeq, residueName } = atom;

    // We only care about backbone atoms - skip everything else
    const isBackbone =
      atomName === "CA" ||
      atomName === "O" ||
      atomName === "P";
    if (!isBackbone) continue;

    const key = `${chainId}:${residueSeq}`;
    if (!residueMap.has(key)) {
      residueMap.set(key, {
        chainId,
        seq: residueSeq,
        residueName,
        caPos: null,
        oPos: null,
        pPos: null,
      });
    }

    const entry = residueMap.get(key)!;
    const pos = new THREE.Vector3(atom.x, atom.y, atom.z);

    if (atomName === "CA")  entry.caPos = pos;
    else if (atomName === "O") entry.oPos = pos;
    else if (atomName === "P")  entry.pPos = pos;
  }

  // -- Step 2: sort by (chainId, seq) - matches DSSP residue order ----------------------
  const sortedEntries = Array.from(residueMap.values()).sort(
    (a, b) => a.chainId.localeCompare(b.chainId) || a.seq - b.seq,
  );

  // -- Step 3: zip SS codes onto protein residues only ------------------------------------
  // DSSP only emits one code per protein residue, in the same order we see them.
  let proteinResidueCounter = 0;

  const summaries: ResidueSummary[] = [];

  for (const entry of sortedEntries) {
    const moleculeType = detectMoleculeType(entry.residueName);

    // Protein residues must have a Cα to be spline-able; nucleic acids need P.
    const isUsable =
      (moleculeType === "protein" && entry.caPos !== null) ||
      ((moleculeType === "dna" || moleculeType === "rna") && entry.pPos !== null);

    if (!isUsable) continue;

    let ssCode: SecondaryStructureCode = "C";
    if (moleculeType === "protein") {
      ssCode = ssPerResidue?.[proteinResidueCounter] ?? "C";
      proteinResidueCounter++;
    }

    summaries.push({
      chainId: entry.chainId,
      seq: entry.seq,
      moleculeType,
      caPos: entry.caPos ?? new THREE.Vector3(), // guarded above
      oPos: entry.oPos,
      pPos: entry.pPos,
      SecondaryStructureCode: ssCode,
    });
  }

  return summaries;
}