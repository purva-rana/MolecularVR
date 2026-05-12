#!/usr/bin/env python3
"""
dssp_only.py <topology_path>

Runs DSSP on frame 0 of a topology file and outputs JSON to stdout.

FIX: Pass the protein AtomGroup to DSSP(), not the full Universe.
     DSSP validates that N/CA/C/O counts are equal across its input.
     A mixed protein+DNA system would fail if we pass Universe because
     DNA has no backbone N/CA/C/O, unbalancing the atom counts.
     Passing only the protein AtomGroup avoids this entirely.
 
FALLBACK: If a protein has incomplete backbone atoms (some residues missing
     O, common in low-resolution structures), DSSP still fails. In that case
     we fall back to all-coil ("C") secondary structure so cartoon rendering
     still works, just without helix/sheet assignment.
 
Output:
{
  "secondaryStructure": ["H","E","C",...] | null,
  "caIndices":          [int, ...],         // protein Cα atom indices
  "pIndices":           [int, ...],         // nucleic acid P atom indices
  "moleculeTypes":      {"A": "protein", "B": "dna", ...}  // chain → type
}
"""

import sys
import json
import warnings

warnings.filterwarnings("ignore")

_real_stdout = sys.stdout
sys.stdout = sys.stderr   # redirect during imports so JSON output stays clean

# ── Residue name sets (mirrors ResidueSummary.ts) ────────────────────────────

PROTEIN_RESIDUES = {
    "ALA", "ARG", "ASN", "ASP", "CYS", "GLN", "GLU", "GLY", "HIS",
    "ILE", "LEU", "LYS", "MET", "PHE", "PRO", "SER", "THR", "TRP",
    "TYR", "VAL", "MSE", "SEC", "PYL", "HID", "HIE", "HIP", "CYX",
}
DNA_RESIDUES = {"DA", "DC", "DG", "DT", "DI"}
RNA_RESIDUES = {"A", "C", "G", "U", "I"}


def detect_molecule_type(resname: str) -> str:
    n = resname.strip().upper()
    if n in PROTEIN_RESIDUES:
        return "protein"
    if n in DNA_RESIDUES:
        return "dna"
    if n in RNA_RESIDUES:
        return "rna"
    return "unknown"


def main():
    if len(sys.argv) < 2:
        print("Usage: dssp_only.py <topology_path>", file=sys.stderr)
        sys.exit(1)

    topology_path = sys.argv[1]

    try:
        import MDAnalysis as mda
    except ImportError:
        print("MDAnalysis not installed.", file=sys.stderr)
        sys.exit(1)

    try:
        universe = mda.Universe(topology_path)
    except Exception as e:
        print(f"Failed to load topology: {e}", file=sys.stderr)
        sys.exit(1)

    secondary_structure = None
    ca_indices: list = []
    p_indices:  list = []
    molecule_types: dict = {}

    # ── Secondary structure (protein only) ───────────────────────────────────
    try:
        from MDAnalysis.analysis.dssp import DSSP

        # Select only protein atoms - avoids N/CA/C/O count mismatch in mixed systems
        protein = universe.select_atoms("protein")

        # debug logs
        print(f"[DEBUG] protein atoms: {len(protein)}", file=sys.stderr)
        print(
            "[DEBUG] residue names:",
            sorted(set(protein.resnames)),
            file=sys.stderr
        )

        if len(protein) > 0:
            ca_atoms = protein.select_atoms("name CA")
            ca_indices = ca_atoms.indices.tolist()

            try:
                dssp = DSSP(protein).run(start=0, stop=1)
                raw_ss = list(dssp.results.dssp[0])

                normalized = []
                for s in raw_ss:
                    if s in ('H', 'G', 'I'):
                        normalized.append('H')
                    elif s in ('E', 'B'):
                        normalized.append('E')
                    else:
                        normalized.append('C')

                secondary_structure = normalized

            except Exception as dssp_err:
                # Incomplete backbone (missing O atoms, etc.) — fall back to all-coil.
                # Cartoon rendering still works; helix/sheet styling is just absent.
                print(
                    f"[dssp_only] DSSP failed (incomplete backbone): {dssp_err}", file=sys.stderr)
                print(
                    "[dssp_only] Falling back to all-coil secondary structure", file=sys.stderr)
                secondary_structure = ["C"] * len(ca_indices)

    except Exception as e:
        print(f"[dssp_only] Protein selection failed: {e}", file=sys.stderr)

    # ── Nucleic acid backbone indices (P atoms) ───────────────────────────────
    p_indices: list[int] = []
    try:
        # Select all phosphorus atoms that belong to nucleic acid residues.
        # MDAnalysis "nucleic" selection covers DNA + RNA.
        nucleic = universe.select_atoms("nucleic and name P")
        p_indices = nucleic.indices.tolist()
    except Exception as e:
        print(f"[dssp_only] P-atom selection failed: {e}", file=sys.stderr)

    # ── Per-chain molecule type ───────────────────────────────────────────────
    try:
        for atom in universe.atoms:
            chain = getattr(atom, "segid", None) or getattr(
                atom, "chainID", "?")
            if chain not in molecule_types:
                mol_type = detect_molecule_type(atom.resname)
                if mol_type != "unknown":
                    molecule_types[chain] = mol_type
    except Exception as e:
        print(
            f"[dssp_only] Molecule type detection failed: {e}", file=sys.stderr)

    # ── Output ────────────────────────────────────────────────────────────────
    sys.stdout = _real_stdout
    json.dump({
        "secondaryStructure": secondary_structure,
        "caIndices":          ca_indices,
        "pIndices":           p_indices,
        "moleculeTypes":      molecule_types,
    }, sys.stdout)


if __name__ == "__main__":
    main()
