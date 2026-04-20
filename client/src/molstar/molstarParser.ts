import { PluginContext } from "molstar/lib/mol-plugin/context";
import { DefaultPluginSpec } from "molstar/lib/mol-plugin/spec";
import { Asset } from "molstar/lib/mol-util/assets";
import { UUID } from "molstar/lib/mol-util";
import { v4 as uuidv4 } from "uuid";
import type { Atom, Bond } from "./molstarUtils";
import type { TrajectoryFrame } from "../World/TrajectoryPlayer";
import { parseTrajectoryFile } from "../trajectoryParsers/trajectoryParser";

import {
  getFileExtension,
  getTopologyFormat,
  getCoordinateFormat,
  isBinaryFormat,
  isTrajectoryFormat,
  extractAtomsAndBonds,
  debugHierarchy,
} from "./molstarUtils";


// ------------------------------------------------------------------
// Plugin is scoped to a class so it can be properly disposed.
// The earlier module-level singleton kept WebGL resources alive across
// hot-reloads and multi-file sessions, which leaked memory.
// ------------------------------------------------------------------

export class MolstarParser {
  private plugin: PluginContext | null = null;

  static debugOnce = false;

  private async getPlugin(): Promise<PluginContext> {
    if (!this.plugin) {
      this.plugin = new PluginContext(DefaultPluginSpec());
      await this.plugin.init();
    }
    return this.plugin;
  }

  async parseFile(file: File): Promise<{ atoms: Atom[]; bonds: Bond[] }> {
    const plugin = await this.getPlugin();

    const ext = getFileExtension(file.name);
    const assetFile: Asset.File = {
      kind: "file",
      id: uuidv4() as UUID,
      name: file.name,
      file: file,
    };

    const data = await plugin.builders.data.readFile({
      file: assetFile,
      label: file.name,
      isBinary: isBinaryFormat(ext),
    });

    const format = getTopologyFormat(ext);
    const trajectory = await plugin.builders.structure.parseTrajectory(
      data.data.ref,
      format,
    );
    const model = await plugin.builders.structure.createModel(trajectory);
    const structureObj = await plugin.builders.structure.createStructure(model);
    const structure = structureObj.obj?.data;

    if (!structure) {
      throw new Error("Molstar returned an empty structure");
    }
    console.log("Structure:", structure);
    console.log("Has units?", structure?.units);

    // -- Debug: run once to confirm all hierarchy paths, then set debugOnce=false --
    if (MolstarParser.debugOnce) {
      debugHierarchy(structure.model);
      MolstarParser.debugOnce = false;
    }

    return extractAtomsAndBonds(structure);
  }

  // async parseTrajectory(
  //   topologyFile: File,
  //   trajectoryFile: File
  // ): Promise<{
  //   atoms: Atom[];
  //   bonds: Bond[];
  //   frames: TrajectoryFrame[];
  // }> {
  //   const plugin = await this.getPlugin();

  //   // Parse topology first
  //   const topologyExt = getFileExtension(topologyFile.name);
  //   const topologyAsset: Asset.File = {
  //     kind: "file",
  //     id: uuidv4() as UUID,
  //     name: topologyFile.name,
  //     file: topologyFile,
  //   };

  //   const topologyData = await plugin.builders.data.readFile({
  //     file: topologyAsset,
  //     label: topologyFile.name,
  //     isBinary: isBinaryFormat(topologyExt),
  //   });

  //   const topologyFormat = getTopologyFormat(topologyExt);
  //   const topologyTrajectory = await plugin.builders.structure.parseTrajectory(
  //     topologyData.data.ref,
  //     topologyFormat
  //   );

  //   // Parse trajectory file
  //   const trajExt = getFileExtension(trajectoryFile.name);
  //   const trajAsset: Asset.File = {
  //     kind: "file",
  //     id: uuidv4() as UUID,
  //     name: trajectoryFile.name,
  //     file: trajectoryFile,
  //   };

  //   const trajData = await plugin.builders.data.readFile({
  //     file: trajAsset,
  //     label: trajectoryFile.name,
  //     isBinary: isBinaryFormat(trajExt),
  //   });

  //   const coordFormat = getCoordinateFormat(trajExt);
  //   const coordinateTrajectory = await plugin.builders.structure.parseTrajectory(
  //     trajData.data.ref,
  //     coordFormat
  //   );

  //   // Create structure from first frame to get topology
  //   const model = await plugin.builders.structure.createModel(topologyTrajectory);
  //   const structureObj = await plugin.builders.structure.createStructure(model);
  //   const structure = structureObj.obj?.data;

  //   if (!structure) {
  //     throw new Error("Molstar returned an empty structure");
  //   }

  //   const { atoms, bonds } = extractAtomsAndBonds(structure);

  //   // Extract all frames from trajectory
  //   const frames: TrajectoryFrame[] = [];
  //   const coordTrajObj = coordinateTrajectory.obj?.data;

  //   if (coordTrajObj && coordTrajObj.frameCount > 0) {
  //     console.log(`[MolstarParser] Extracting ${coordTrajObj.frameCount} frames`);

  //     for (let frameIndex = 0; frameIndex < coordTrajObj.frameCount; frameIndex++) {
  //       const frameModel = await plugin.builders.structure.createModel(
  //         coordinateTrajectory,
  //         { modelIndex: frameIndex }
  //       );
  //       const frameStructure = await plugin.builders.structure.createStructure(frameModel);

  //       if (frameStructure.obj?.data) {
  //         const conformation = frameStructure.obj.data.model.atomicConformation;
  //         const atomCount = atoms.length;
  //         const coordinates = new Float32Array(atomCount * 3);

  //         for (let i = 0; i < atomCount; i++) {
  //           coordinates[i * 3] = conformation.x[i];
  //           coordinates[i * 3 + 1] = conformation.y[i];
  //           coordinates[i * 3 + 2] = conformation.z[i];
  //         }

  //         frames.push({ frameIndex, coordinates });
  //       }
  //     }

  //     console.log(`[MolstarParser] Extracted ${frames.length} frames successfully`);
  //   }

  //   return { atoms, bonds, frames };
  // }
  //   async parseTrajectory(
  //   topologyFile: File,
  //   trajectoryFile: File
  // ): Promise<{
  //   atoms: Atom[];
  //   bonds: Bond[];
  //   frames: TrajectoryFrame[];
  // }> {
  //   const plugin = await this.getPlugin();

  //   // -------------------------------
  //   // 1. LOAD FILES
  //   // -------------------------------
  //   const topologyExt = getFileExtension(topologyFile.name);
  //   const trajExt = getFileExtension(trajectoryFile.name);

  //   const topologyData = await plugin.builders.data.readFile({
  //     file: {
  //       kind: "file",
  //       id: uuidv4() as UUID,
  //       name: topologyFile.name,
  //       file: topologyFile,
  //     },
  //     label: topologyFile.name,
  //     isBinary: isBinaryFormat(topologyExt),
  //   });

  //   const trajData = await plugin.builders.data.readFile({
  //     file: {
  //       kind: "file",
  //       id: uuidv4() as UUID,
  //       name: trajectoryFile.name,
  //       file: trajectoryFile,
  //     },
  //     label: trajectoryFile.name,
  //     isBinary: isBinaryFormat(trajExt),
  //   });

  //   // -------------------------------
  //   // 2. PARSE TOPOLOGY
  //   // -------------------------------
  //   const topologyFormat = getTopologyFormat(topologyExt);

  //   const topologyTrajectory =
  //     await plugin.builders.structure.parseTrajectory(
  //       topologyData.data.ref,
  //       topologyFormat
  //     );

  //   // -------------------------------
  //   // 3. PARSE COORDINATES (CORRECT WAY)
  //   // -------------------------------
  //   const coordinateFormat = getCoordinateFormat(trajExt);

  //   const coordinates = await plugin.state.data.applyAction(
  //     plugin.state.data.build().toRoot().apply(
  //       // THIS is the correct transform Mol* expects
  //       StateTransforms.Data.ParseTrajectory,
  //     {
  //       data: trajData.data,
  //       format: coordinateFormat,
  //     }
  //     )
  //   );

  //   // -------------------------------
  //   // 4. COMBINE TO TRAJECTORY
  //   // -------------------------------
  //   const combinedTrajectory =
  //     await plugin.builders.structure.createTrajectory(
  //       topologyTrajectory,
  //       coordinates
  //     );

  //   // -------------------------------
  //   // 5. EXTRACT STATIC TOPOLOGY
  //   // -------------------------------
  //   const model = await plugin.builders.structure.createModel(
  //     combinedTrajectory,
  //     { modelIndex: 0 }
  //   );

  //   const structureObj =
  //     await plugin.builders.structure.createStructure(model);

  //   const structure = structureObj.obj?.data;

  //   if (!structure) {
  //     throw new Error("Molstar returned empty structure");
  //   }

  //   const { atoms, bonds } = extractAtomsAndBonds(structure);

  //   // -------------------------------
  //   // 6. EXTRACT FRAMES
  //   // -------------------------------
  //   const frames: TrajectoryFrame[] = [];

  //   const trajDataObj = combinedTrajectory.obj?.data;

  //   if (!trajDataObj || trajDataObj.frameCount === 0) {
  //     throw new Error("No trajectory frames found");
  //   }

  //   console.log(
  //     `[MolstarParser] Extracting ${trajDataObj.frameCount} frames`
  //   );

  //   for (let i = 0; i < trajDataObj.frameCount; i++) {
  //     const frameModel =
  //       await plugin.builders.structure.createModel(
  //         combinedTrajectory,
  //         { modelIndex: i }
  //       );

  //     const frameStructure =
  //       await plugin.builders.structure.createStructure(frameModel);

  //     const data = frameStructure.obj?.data;
  //     if (!data) continue;

  //     const conf = data.model.atomicConformation;

  //     const atomCount = conf.x.length;
  //     const coordinates = new Float32Array(atomCount * 3);

  //     for (let j = 0; j < atomCount; j++) {
  //       coordinates[j * 3] = conf.x[j];
  //       coordinates[j * 3 + 1] = conf.y[j];
  //       coordinates[j * 3 + 2] = conf.z[j];
  //     }

  //     frames.push({
  //       frameIndex: i,
  //       coordinates,
  //     });
  //   }

  //   console.log(
  //     `[MolstarParser] Extracted ${frames.length} frames successfully`
  //   );

  //   return { atoms, bonds, frames };
  // }

  // async parseTrajectory3(
  //   topologyFile: File,
  //   trajectoryFile: File
  // ): Promise<{
  //   atoms: Atom[];
  //   bonds: Bond[];
  //   frames: TrajectoryFrame[];
  // }> {
  //   // 1. topology via Mol*
  //   const { atoms, bonds } = await this.parseFile(topologyFile);

  //   // 2. trajectory via external parser
  //   const { frames, atomCount } = await parseTrajectoryFile(trajectoryFile);

  //   if (atoms.length !== atomCount) {
  //     console.error("[MolstarParser] Topology/trajectory mismatch", {
  //       topologyAtoms: atoms.length,
  //       trajectoryAtoms: atomCount,
  //     });

  //     throw new Error(
  //       `Atom count mismatch: topology (${atoms.length}) vs trajectory (${atomCount})`
  //     );
  //   }

  //   console.log(
  //     `[MolstarParser] Trajectory ready: ${frames.length} frames`
  //   );


  //   return { atoms, bonds, frames: [] };
  // }

  async parseTrajectory(
    topologyFile: File,
    trajectoryFile: File
  ): Promise<{
    atoms: Atom[];
    bonds: Bond[];
    frames: TrajectoryFrame[];
  }> {
    const plugin = await this.getPlugin();

    // -------------------------------
    // 1. Load BOTH files together
    // -------------------------------
    const trajectory = await plugin.builders.structure.loadTrajectory({
      model: {
        kind: "file",
        file: topologyFile,
      },
      coordinates: {
        kind: "file",
        file: trajectoryFile,
        format: "xtc",
      },
    });

    // -------------------------------
    // 2. Extract first structure
    // -------------------------------
    const model = await plugin.builders.structure.createModel(trajectory);
    const structureObj =
      await plugin.builders.structure.createStructure(model);

    const structure = structureObj.obj?.data;

    if (!structure) {
      throw new Error("Molstar returned empty structure");
    }

    const { atoms, bonds } = extractAtomsAndBonds(structure);

    // -------------------------------
    // 3. Extract frames
    // -------------------------------
    const frames: TrajectoryFrame[] = [];

    const traj = trajectory.obj?.data;

    if (!traj || traj.frameCount === 0) {
      throw new Error("No frames in trajectory");
    }

    console.log(`[MolstarParser] Extracting ${traj.frameCount} frames`);

    for (let i = 0; i < traj.frameCount; i++) {
      const frameModel =
        await plugin.builders.structure.createModel(trajectory, {
          modelIndex: i,
        });

      const frameStructure =
        await plugin.builders.structure.createStructure(frameModel);

      const data = frameStructure.obj?.data;
      if (!data) continue;

      const conf = data.model.atomicConformation;
      const atomCount = conf.x.length;

      const coords = new Float32Array(atomCount * 3);

      for (let j = 0; j < atomCount; j++) {
        coords[j * 3] = conf.x[j];
        coords[j * 3 + 1] = conf.y[j];
        coords[j * 3 + 2] = conf.z[j];
      }

      frames.push({
        frameIndex: i,
        coordinates: coords,
      });
    }

    console.log(`[MolstarParser] Extracted ${frames.length} frames`);

    return { atoms, bonds, frames };
  }

  dispose(): void {
    this.plugin?.dispose();
    this.plugin = null;
  }
}
