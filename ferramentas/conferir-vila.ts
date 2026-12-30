/** O que o servidor diz de uma vila: cada célula contada em placares, que os Golems não têm como influenciar. */
import { setTimeout as esperar } from "node:timers/promises";
import type { Lote, Vila } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import type { MundoDeTeste } from "./jogo-de-teste.ts";

export interface Conferido { nome: string; tipo: string; total: number; certos: number; tapados: number }

export async function conferirNoServidor(m: MundoDeTeste, v: Vila): Promise<{ lotes: Conferido[]; luzes: number; acesas: number; arados: number; pes: number }> {
	const lotes = v.lotes.filter((l): l is Lote & Required<Pick<Lote, "projeto" | "origem">> => l.projeto !== undefined && l.origem !== undefined);
	const la = (l: { origem: Pos }, p: Pos) => `${l.origem.x + p.x} ${l.origem.y + p.y} ${l.origem.z + p.z}`;
	const xs = lotes.flatMap((l) => [l.origem.x, l.origem.x + l.projeto.tamanho.x]);
	const zs = lotes.flatMap((l) => [l.origem.z, l.origem.z + l.projeto.tamanho.z]);
	// Longe dos jogadores, o servidor não carrega o terreno e nenhum bloco confere.
	m.comando(`forceload add ${Math.min(...xs)} ${Math.min(...zs)} ${Math.max(...xs)} ${Math.max(...zs)}`, "scoreboard objectives add prova dummy", ...["luz", "arados", "pes"].map((n) => `scoreboard players set ${n} prova 0`));
	await esperar(5_000);
	let luzes = 0;
	for (const l of lotes) {
		m.comando(`scoreboard players set certos${l.id} prova 0`, `scoreboard players set livres${l.id} prova 0`);
		const horta = l.tipo === "plantacao" || l.tipo === "bosque" || l.tipo === "cercado";
		for (const b of l.projeto.blocos) {
			// Na plantação a terra vira grama, chão arado ou poço, e a porteira muda de frente quando alguém passa.
			const valem = !horta ? [b.estado] : b.estado === "dirt" ? ["dirt", "grass_block", "farmland", "water", `${l.pedido?.madeira ?? v.madeira}_slab[waterlogged=true]`] : [b.estado.replace(/\[.*/, "")];
			for (const e of valem) m.comando(`execute if block ${la(l, b)} ${e} run scoreboard players add certos${l.id} prova 1`);
			if (l.tipo === "plantacao" && b.y === 0) m.comando(`execute if block ${la(l, b)} farmland run scoreboard players add arados prova 1`);
			if (l.tipo === "casa" || horta || !/torch|lantern/.test(b.estado)) continue;
			luzes++;
			m.comando(`execute if block ${la(l, b)} ${b.estado} run scoreboard players add luz prova 1`);
		}
		for (const p of l.projeto.vazios) {
			m.comando(`execute if block ${la(l, p)} #air run scoreboard players add livres${l.id} prova 1`);
			if (l.tipo === "bosque") for (const e of ["#saplings", "#logs", "#leaves"]) m.comando(`execute if block ${la(l, p)} ${e} run scoreboard players add livres${l.id} prova 1`);
			if (l.tipo === "plantacao") m.comando(...[`livres${l.id}`, "pes"].map((n) => `execute if block ${la(l, p)} wheat run scoreboard players add ${n} prova 1`));
		}
		await esperar(500);
	}
	await esperar(3_000);
	const conta = async (nome: string) => Number((await m.perguntar(`scoreboard players get ${nome} prova`, new RegExp(`${nome} has (\\d+) \\[`)))[1]);
	const feitos: Conferido[] = [];
	for (const l of lotes) feitos.push({ nome: l.nome, tipo: l.tipo, total: l.projeto.blocos.length, certos: await conta(`certos${l.id}`), tapados: l.projeto.vazios.length - await conta(`livres${l.id}`) });
	return { lotes: feitos, luzes, acesas: await conta("luz"), arados: await conta("arados"), pes: await conta("pes") };
}
