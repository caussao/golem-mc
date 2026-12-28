/**
 * Prova da fase 0 no jogo: o Golem ouve o dono, anda até ele, usa /tp, tem os comandos proibidos
 * recusados e volta depois de /kill.
 *
 *   npm run sonda -- <config/mcpfabric.config.json da instância> <nome do Golem> <seu nome>
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { type Evento, Ponte } from "@golem/corpo";

interface Posicao { x: number; y: number; z: number }
interface Estado extends Posicao { health: number; gameMode: string }
interface Jogador extends Posicao { uuid: string; health?: number }

export interface Provas {
	ponte: Ponte;
	golem: string;
	dono: string;
	/** Os jogadores ao redor vêm da ponte sem nome, só com UUID. */
	donoUuid: string;
	/** Chamado antes de esperar o dono dizer `golem, <pedido>` no chat. */
	aoPedir: (pedido: "vem" | "tp") => void | Promise<void>;
	registrar: (linha: string) => void;
	prazoChatMs?: number;
}

const distancia = (a: Posicao, b: Posicao) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export async function provar({ ponte, golem, dono, donoUuid, aoPedir, registrar, prazoChatMs = 120_000 }: Provas): Promise<void> {
	const estado = () => ponte.chamar<Estado>("player.getState");
	const falhar = (motivo: string): never => { throw new Error(motivo); };

	async function esperarEvento(desde: number, tipo: string, aceitar: (e: Evento) => boolean, prazoMs: number): Promise<Evento> {
		const fim = Date.now() + prazoMs;
		for (let cursor = desde; Date.now() < fim; await esperar(50)) {
			const { eventos, ultimo } = await ponte.eventos(cursor, [tipo]);
			const achado = eventos.find(aceitar);
			if (achado) return achado;
			cursor = Math.max(cursor, ultimo);
		}
		return falhar(`nada de "${tipo}" em ${prazoMs / 1000} s`);
	}
	const ultimoEvento = async () => (await ponte.eventos(0, [])).ultimo;

	async function ouvir(pedido: "vem" | "tp"): Promise<void> {
		const desde = await ultimoEvento();
		await aoPedir(pedido);
		await esperarEvento(desde, "chat", (e) => {
			const { sender, kind, text } = e.data as { sender?: string; kind?: string; text?: string };
			return sender === dono && kind === "chat" && new RegExp(`golem,? +${pedido}\\b`, "i").test(text ?? "");
		}, prazoChatMs);
	}

	/** Manda um comando e devolve a resposta do golem-guard. */
	async function comando(texto: string): Promise<string> {
		const desde = await ultimoEvento();
		await ponte.chamar("chat.send", { message: texto });
		const e = await esperarEvento(desde, "system_message", (x) => String(x.data.text).startsWith("[golem-guard] "), 5_000);
		return String(e.data.text).slice("[golem-guard] ".length);
	}

	async function acharDono(): Promise<Jogador> {
		const { entities } = await ponte.chamar<{ entities: Jogador[] }>("perception.entities", { radius: 64, kinds: ["player"] });
		return entities.find((e) => e.uuid === donoUuid) ?? falhar(`${dono} não está à vista (64 blocos)`);
	}

	await ponte.conferir(golem);
	registrar(`ok  conectado como ${golem}, sem recursos proibidos`);

	const tempos: number[] = [];
	for (let i = 0; i < 100; i++) {
		const inicio = performance.now();
		await estado();
		tempos.push(performance.now() - inicio);
	}
	tempos.sort((a, b) => a - b);
	registrar(`ok  tempo de resposta da ponte: mediana ${tempos[50]!.toFixed(0)} ms, p95 ${tempos[95]!.toFixed(0)} ms (100 leituras)`);

	await ouvir("vem");
	const alvo = await acharDono();
	const antes = distancia(await estado(), alvo);
	if (antes < 5) falhar(`fique a pelo menos 5 blocos do Golem (está a ${antes.toFixed(1)})`);
	await ponte.chamar("nav.pathTo", { x: alvo.x, y: alvo.y, z: alvo.z, reachRadius: 2, timeoutSeconds: 60, allowDig: false, allowPillar: false });
	for (const fim = Date.now() + 60_000; Date.now() < fim; await esperar(200)) {
		if (!(await ponte.chamar<{ active: boolean }>("nav.status")).active) break;
	}
	const depois = distancia(await estado(), alvo);
	if (depois > 4) falhar(`parou a ${depois.toFixed(1)} blocos do dono`);
	registrar(`ok  ouviu "vem" e andou: de ${antes.toFixed(1)} para ${depois.toFixed(1)} blocos`);

	await ouvir("tp");
	const longe = await estado();
	const resposta = await comando(`/tp ${dono}`);
	if (!resposta.startsWith("ok")) falhar(`/tp recusado: ${resposta}`);
	await esperar(500);
	const chegou = await estado();
	const perto = distancia(chegou, await acharDono());
	if (perto > 3) falhar(`/tp deixou o Golem a ${perto.toFixed(1)} blocos do dono`);
	registrar(`ok  /tp ${dono}: percorreu ${distancia(longe, chegou).toFixed(0)} blocos`);

	const proibidos = [
		"/tp 0 200 0", "/tp @p", `/tp ${dono} ${golem}`, `/kill ${dono}`, "/kill @e", "/gamemode creative",
		"/give @s minecraft:diamond", `/execute as ${dono} run kill`,
	];
	for (const texto of proibidos) {
		const r = await comando(texto);
		if (!r.startsWith("negado")) falhar(`${texto} deveria ser negado: ${r}`);
		await esperar(500);
	}
	const fim = await estado();
	if (distancia(fim, chegou) > 2 || fim.gameMode !== "survival" || fim.health <= 0) falhar("um comando proibido teve efeito no Golem");
	if (((await acharDono()).health ?? 0) <= 0) falhar("um comando proibido matou o dono");
	registrar(`ok  ${proibidos.length} comandos proibidos recusados, sem efeito`);

	const itens = async () => {
		const { hotbar, main, armor, offhand } = await ponte.chamar<Record<string, unknown>>("player.getInventory");
		if (!Array.isArray(hotbar) || hotbar.length === 0) falhar("ponha algum item na barra do Golem para testar o /kill");
		return JSON.stringify({ hotbar, main, armor, offhand });
	};
	const guardado = await itens();
	const morte = await ultimoEvento();
	await ponte.chamar("chat.send", { message: "/kill" });
	await esperarEvento(morte, "self_death", () => true, 5_000);
	await esperar(1_500);
	await ponte.chamar("screen.close");
	for (const limite = Date.now() + 10_000; (await estado()).health <= 0; await esperar(200)) {
		if (Date.now() > limite) falhar("não renasceu");
	}
	await esperar(500);
	if ((await itens()) !== guardado) falhar("o inventário mudou depois da morte");
	registrar("ok  /kill: morreu, renasceu e manteve o inventário");
}

if (import.meta.main) {
	const [configuracao, golem, dono] = process.argv.slice(2);
	if (!configuracao || !golem || !dono) {
		console.error("uso: npm run sonda -- <mcpfabric.config.json da instância> <nome do Golem> <seu nome>");
		process.exit(2);
	}
	const conhecidos = JSON.parse(
		await readFile(join(import.meta.dirname, "../../../run/servidor/usercache.json"), "utf8"),
	) as { name: string; uuid: string }[];
	const donoUuid = conhecidos.find((j) => j.name === dono)?.uuid;
	if (!donoUuid) throw new Error(`${dono} ainda não entrou no servidor em run/servidor`);
	await provar({
		ponte: await Ponte.daConfiguracao(configuracao),
		golem,
		dono,
		donoUuid,
		registrar: (l) => console.log(l),
		aoPedir: (p) => console.log(p === "vem"
			? "\n>> Fique entre 5 e 40 blocos do Golem e diga no chat: golem, vem"
			: "\n>> Vá para longe e diga no chat: golem, tp"),
	});
	console.log("\nFase 0 aprovada.");
}
