import { PluginContext } from "molstar/lib/mol-plugin/context";
import { DefaultPluginSpec } from "molstar/lib/mol-plugin/spec";
import { Asset } from "molstar/lib/mol-util/assets";
import { UUID } from "molstar/lib/mol-util";
import { v4 as uuidv4 } from "uuid";

import {
  getFileExtension,
  getTopologyFormat,
  isBinaryFormat,
  extractAtomsAndBonds,
  debugHierarchy,
} from "./molstarUtils";

import type { Atom, Bond } from "./molstarUtils";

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

  dispose(): void {
    this.plugin?.dispose();
    this.plugin = null;
  }
}
