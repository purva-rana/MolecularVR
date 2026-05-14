#!/usr/bin/env python3
"""
parse_trajectory.py <topology_path> <trajectory_path>

Parses a molecular dynamics trajectory using MDAnalysis and outputs JSON to stdout.
MDAnalysis auto-detects formats, so XTC, TRR, DCD, NC, GRO (multi-frame), etc. all work.
Now also runs DSSP on frame 0 to assign secondary structure per residue.

Output JSON schema:
{
  "atomCount":          int,
  "frames":             [[x0,y0,z0,...], ...],
  "secondaryStructure": ["H","E","C",...] | null,
  "caIndices":          [int, ...],
  "pIndices":           [int, ...],
  "moleculeTypes":      {"A": "protein", "B": "dna", ...}
}
"""

import sys
import json
import warnings
import numpy as np

warnings.filterwarnings("ignore")

_real_stdout = sys.stdout
sys.stdout = sys.stderr

# ── Residue name sets ────────────────────────────────────────────────────────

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


def get_secondary_structure(universe):
    """
    Run DSSP on the protein AtomGroup from frame 0.
    Returns (ss_list, ca_indices).
    Falls back to all-coil if DSSP fails (incomplete backbone, mixed system, etc.)

    """
    try:
        from MDAnalysis.analysis.dssp import DSSP
    except ImportError:
        print("[parse_trajectory] DSSP not available", file=sys.stderr)
        return None, []

    try:
        protein = universe.select_atoms("protein")
        
        # debug logs
        print(f"[DEBUG] protein atoms: {len(protein)}", file=sys.stderr)
        print(
            "[DEBUG] residue names:",
            sorted(set(protein.resnames)),
            file=sys.stderr
        )

        if len(protein) > 0:

            # ------------------------------------------------------------------
            # GRO/GROMACS compatibility fix:
            #
            # Many GRO files use:
            #   OC1 / OC2
            #
            # instead of canonical:
            #   O / OXT
            #
            # DSSP explicitly searches for backbone atom name "O".
            # Without normalization, terminal residues appear incomplete.
            # ------------------------------------------------------------------

            renamed_atoms = []

            for atom in protein.atoms:

                # Preserve original name for restoration later
                renamed_atoms.append((atom, atom.name))

                if atom.name == "OC1":
                    atom.name = "O"

                elif atom.name == "OC2":
                    atom.name = "OXT"

            # Debug backbone counts after normalization
            n_count = len(protein.select_atoms("name N"))
            ca_count = len(protein.select_atoms("name CA"))
            c_count = len(protein.select_atoms("name C"))
            o_count = len(protein.select_atoms("name O"))

            print(
                f"[DEBUG] normalized backbone counts "
                f"N={n_count} CA={ca_count} C={c_count} O={o_count}",
                file=sys.stderr
            )
        
            ca_atoms   = protein.select_atoms("name CA")
            ca_indices = ca_atoms.indices.tolist()

            # universe.trajectory[0]

            try: 
                # Pass protein AtomGroup, NOT universe - avoids N/CA/C/O count mismatch
                # in mixed protein+DNA systems (DNA has no backbone N/CA/C/O)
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

                print(
                    f"[parse_trajectory] DSSP done: {len(normalized)} residues", file=sys.stderr)
                return normalized, ca_indices
        
            except Exception as dssp_err:
                # Incomplete backbone — fall back to all-coil so rendering still works
                print(f"[parse_trajectory] DSSP failed: {dssp_err}", file=sys.stderr)
                print("[parse_trajectory] Falling back to all-coil", file=sys.stderr)
                return ["C"] * len(ca_indices), ca_indices
            
            finally:
                # Restore original atom names so Universe is unchanged
                for atom, original_name in renamed_atoms:
                    atom.name = original_name

        elif len(protein) == 0:
            return None, []

    except Exception as e:
        print(f"[parse_trajectory] protein selection failed: {e}", file=sys.stderr)
        return None, []


def get_nucleic_indices(universe) -> list[int]:
    """Return indices of all nucleic acid P atoms."""
    try:
        nucleic = universe.select_atoms("nucleic and name P")
        return nucleic.indices.tolist()
    except Exception as e:
        print(
            f"[parse_trajectory] P-atom selection failed: {e}", file=sys.stderr)
        return []


def get_molecule_types(universe) -> dict:
    """Return {chainId: moleculeType} for each chain."""
    types: dict = {}
    try:
        for atom in universe.atoms:
            chain = getattr(atom, "segid", None) or getattr(
                atom, "chainID", "?")
            if chain not in types:
                mol_type = detect_molecule_type(atom.resname)
                if mol_type != "unknown":
                    types[chain] = mol_type
    except Exception as e:
        print(
            f"[parse_trajectory] Molecule type detection failed: {e}", file=sys.stderr)
    return types


def main():
    if len(sys.argv) < 3:
        print("Usage: parse_trajectory.py <topology> <trajectory>", file=sys.stderr)
        sys.exit(1)

    topology_path = sys.argv[1]
    trajectory_path = sys.argv[2]

    try:
        import MDAnalysis as mda
    except ImportError:
        print("MDAnalysis not installed.", file=sys.stderr)
        sys.exit(1)

    try:
        universe = mda.Universe(topology_path, trajectory_path)
    except Exception as e:
        print(f"Failed to load files: {e}", file=sys.stderr)
        sys.exit(1)

    atom_count = universe.atoms.n_atoms
    secondary_structure, ca_indices = get_secondary_structure(universe)
    p_indices = get_nucleic_indices(universe)
    molecule_types = get_molecule_types(universe)

    frames = []
    for _ts in universe.trajectory:
        flat = universe.atoms.positions.astype(np.float32).flatten().tolist()
        frames.append(flat)

    output = {
        "atomCount":          atom_count,
        "frames":             frames,
        "secondaryStructure": secondary_structure,
        "caIndices":          ca_indices,
        "pIndices":           p_indices,
        "moleculeTypes":      molecule_types,
    }

    sys.stdout = _real_stdout
    json.dump(output, sys.stdout)


if __name__ == "__main__":
    main()
