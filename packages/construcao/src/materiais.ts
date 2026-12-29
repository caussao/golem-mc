import type { BlocoDoProjeto, Estado } from "./contrato.ts";
import { lerEstado } from "./estados.ts";

/** Blocos que se põem com um item de outro nome. */
const ITEM: Readonly<Record<string, string>> = {
	redstone_wire: "redstone", tripwire: "string", water: "water_bucket", lava: "lava_bucket", powder_snow: "powder_snow_bucket", fire: "flint_and_steel", soul_fire: "flint_and_steel",
	wheat: "wheat_seeds", carrots: "carrot", potatoes: "potato", beetroots: "beetroot_seeds", melon_stem: "melon_seeds", attached_melon_stem: "melon_seeds", pumpkin_stem: "pumpkin_seeds",
	attached_pumpkin_stem: "pumpkin_seeds", torchflower_crop: "torchflower_seeds", pitcher_crop: "pitcher_pod", cocoa: "cocoa_beans", sweet_berry_bush: "sweet_berries", cave_vines: "glow_berries",
	cave_vines_plant: "glow_berries", kelp_plant: "kelp", tall_seagrass: "seagrass", bamboo_sapling: "bamboo", weeping_vines_plant: "weeping_vines", twisting_vines_plant: "twisting_vines",
	big_dripleaf_stem: "big_dripleaf", farmland: "dirt", dirt_path: "dirt", water_cauldron: "cauldron", lava_cauldron: "cauldron", powder_snow_cauldron: "cauldron", candle_cake: "cake",
};
/** Propriedade que diz quantos itens iguais há na mesma célula. */
const CONTAGEM = ["candles", "eggs", "pickles", "layers", "flower_amount", "segment_amount"];

/** O item que põe este bloco e quantos gasta. Zero para a metade que vem junto: topo da porta e cabeceira da cama. */
export function itemDe(estado: Estado): { item: string; quantidade: number } {
	const { id, props } = lerEstado(estado);
	const item = ITEM[id] ?? id.replace(/^stripped_/, "")
		.replace(/^potted_.*/, "flower_pot").replace(/_candle_cake$/, "_candle")
		.replace(/(^|_)wall_(torch|sign|banner|hanging_sign|fan|head|skull)$/, "$1$2");
	if (/^(cave_|void_)?air$|^(piston_head|moving_piston|structure_void)$/.test(id) || props.half === "upper" || props.part === "head") return { item, quantidade: 0 };
	const contagem = Number(CONTAGEM.map((c) => props[c]).find(Boolean) ?? 1);
	return { item, quantidade: props.type === "double" ? 2 : contagem };
}

export function materiais(blocos: readonly BlocoDoProjeto[]): Map<string, number> {
	const m = new Map<string, number>();
	const somar = (item: string, quantidade: number) => { if (quantidade > 0) m.set(item, (m.get(item) ?? 0) + quantidade); };
	for (const b of blocos) {
		const { item, quantidade } = itemDe(b.estado);
		somar(item, quantidade);
		// Vaso com planta e bolo com vela levam dois itens.
		const dentro = /^(?:minecraft:)?(?:potted_(\w+)|(\w+)_candle_cake)/.exec(b.estado);
		if (dentro) somar(dentro[1]?.replace(/^(flowering_)?azalea_bush$/, "$1azalea") ?? "cake", 1);
		else if (/^(minecraft:)?candle_cake/.test(b.estado)) somar("candle", 1);
	}
	return m;
}
