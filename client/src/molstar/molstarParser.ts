import { PluginContext } from "molstar/lib/mol-plugin/context";
import { DefaultPluginSpec } from "molstar/lib/mol-plugin/spec";
import { Asset } from "molstar/lib/mol-util/assets";
import { UUID } from "molstar/lib/mol-util";
import { v4 as uuidv4 } from "uuid";

import {
  getFileExtension,
  getTrajectoryFormat,
  isBinaryFormat,
  extractAtomsAndBonds,
} from "./molstarUtils";

import type { Atom, Bond } from "./molstarUtils";

let plugin: PluginContext | null = null;

async function getPlugin() {
  if (!plugin) {
    plugin = new PluginContext(DefaultPluginSpec());
    await plugin.init();
  }
  return plugin;
}

export async function parseWithMolstar( file: File,): Promise<{
  atoms: Atom[]; bonds: Bond[] 
}> {
  const plugin = await getPlugin();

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

  const format = getTrajectoryFormat(ext);
  const trajectory = await plugin.builders.structure.parseTrajectory(
    data.data.ref,
    format,
  );

  const model = await plugin.builders.structure.createModel(trajectory);
  const structureObj = await plugin.builders.structure.createStructure(model);
  const structure = structureObj.obj?.data;

  console.log("Structure:", structure);
  console.log("Has units?", structure?.units);
  return extractAtomsAndBonds(structure);
}
