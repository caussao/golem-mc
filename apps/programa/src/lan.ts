/** Mundos que alguém abriu com "Abrir para a LAN", neste computador ou em outro da mesma rede. */
import { createHash } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import type { Ponte } from "@golem/corpo";
import { uuidOffline } from "../../../ferramentas/jogo-de-teste.ts";

/** Para onde o Minecraft anuncia o mundo aberto, a cada 1,5 s. */
const GRUPO = "224.0.2.60";
const PORTA = 4445;
const ESQUECER = 7_000;
/** Ninguém tem tantos mundos na rede: mais que isto é alguém enchendo a lista. */
const MAXIMO = 32;

export interface MundoNaLan {
	nome: string;
	/** `ip:porta` */
	endereco: string;
	/** Aberto neste computador. */
	daqui: boolean;
}

/** Um endereço IPv4 deste computador e o tamanho da rede dele. */
export interface Placa { ip: string; prefixo: number }

const minhasPlacas = (): Placa[] => Object.values(networkInterfaces()).flat()
	.flatMap((i) => (i?.family === "IPv4" ? [{ ip: i.address, prefixo: Number(i.cidr?.split("/")[1] ?? 32) }] : []));

const numero = (ip: string) => ip.split(".").reduce((n, p) => n * 256 + Number(p), 0);
const mesmaRede = (a: string, b: string, prefixo: number) => prefixo > 0 && Math.floor(numero(a) / 2 ** (32 - prefixo)) === Math.floor(numero(b) / 2 ** (32 - prefixo));
const PRIVADAS: readonly Placa[] = [{ ip: "10.0.0.0", prefixo: 8 }, { ip: "172.16.0.0", prefixo: 12 }, { ip: "192.168.0.0", prefixo: 16 }, { ip: "169.254.0.0", prefixo: 16 }, { ip: "127.0.0.0", prefixo: 8 }];

/** Uma faixa privada, ou a rede de uma placa daqui: VPNs de jogo, como Radmin e Hamachi, usam outras faixas. Como `LanLogin.java`. */
export const daRedeLocal = (ip: string, placas = minhasPlacas()): boolean =>
	/^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split(".").every((p) => Number(p) < 256)
	&& [...PRIVADAS, ...placas.filter((p) => p.prefixo >= 8)].some((r) => mesmaRede(ip, r.ip, r.prefixo));

/** O nome vem da rede: sem cores do jogo, sem caracteres invisíveis e sem tamanho exagerado. */
export function limparNome(bruto: string): string {
	const n = bruto.replace(/§./gsu, "").replace(/[\p{C}\p{Zl}\p{Zp}\ufffd]/gu, "").replace(/\s+/g, " ").trim();
	return [...n].slice(0, 60).join("") || "Mundo sem nome";
}

/** Entende um aviso de mundo aberto. `undefined`: não é um, ou não veio da rede local. */
export function lerAviso(dados: Uint8Array, ip: string, placas = minhasPlacas()): MundoNaLan | undefined {
	if (dados.length > 1024 || !daRedeLocal(ip, placas)) return undefined;
	const [, nome, porta] = /^\[MOTD\](.*?)\[\/MOTD\].*?\[AD\](\d{1,5})\[\/AD\]/s.exec(new TextDecoder().decode(dados)) ?? [];
	if (nome === undefined || !(Number(porta) >= 1 && Number(porta) <= 65535)) return undefined;
	// O aviso daqui chega com o IP da rede, que muda com o Wi-Fi; o de dentro é sempre o mesmo.
	const daqui = ip.startsWith("127.") || placas.some((p) => p.ip === ip);
	return { nome: limparNome(nome), endereco: `${daqui ? "127.0.0.1" : ip}:${Number(porta)}`, daqui };
}

/** Ouve os avisos enquanto estiver aberto. Não manda nada para a rede. */
export class OuvinteDaLan {
	readonly #vistos = new Map<string, { mundo: MundoNaLan; quando: number }>();
	readonly #rede: Socket;
	readonly #relogio: NodeJS.Timeout;
	readonly #validade: number;
	#erro: string | undefined;

	/** As opções são só para os testes. */
	constructor(o: { porta?: number; ip?: string; validade?: number } = {}) {
		this.#validade = o.validade ?? ESQUECER;
		// O Minecraft aberto neste computador ouve a mesma porta: sem isto, só um dos dois conseguiria.
		this.#rede = createSocket({ type: "udp4", reuseAddr: true });
		this.#rede.on("message", (dados, de) => {
			const mundo = lerAviso(dados, de.address);
			if (!mundo) return;
			this.#limpar();
			if (this.#vistos.has(mundo.endereco) || this.#vistos.size < MAXIMO) this.#vistos.set(mundo.endereco, { mundo, quando: Date.now() });
		});
		this.#rede.on("error", (e) => { this.#erro = e.message; });
		this.#rede.bind(o.porta ?? PORTA, o.ip, () => this.#entrar());
		// O Wi-Fi pode cair e voltar, ou a VPN pode abrir depois.
		this.#relogio = setInterval(() => this.#entrar(), 10_000).unref();
		this.#rede.unref();
	}

	/** Por que não dá para ouvir, se não der. */
	get erro(): string | undefined { return this.#erro; }

	/** Pede os avisos em cada rede deste computador. */
	#entrar(): void {
		for (const { ip } of minhasPlacas()) {
			try { this.#rede.addMembership(GRUPO, ip); } catch { /* Já pedido, ou a placa não aceita. */ }
		}
	}

	#limpar(): void {
		for (const [k, v] of this.#vistos) if (Date.now() - v.quando > this.#validade) this.#vistos.delete(k);
	}

	/** Os daqui primeiro, depois por nome. */
	mundos(): MundoNaLan[] {
		this.#limpar();
		return [...this.#vistos.values()].map((v) => v.mundo).sort((a, b) => Number(b.daqui) - Number(a.daqui) || a.nome.localeCompare(b.nome) || a.endereco.localeCompare(b.endereco));
	}

	fechar(): void {
		clearInterval(this.#relogio);
		try { this.#rede.close(); } catch { /* Nunca chegou a abrir, ou já fechou. */ }
	}
}

const RAIZ = join(import.meta.dirname, "..", "..", "..");
const LIBS = join(RAIZ, "mods", "golem-guard", "build", "libs");

/**
 * Deixa o jogo do Golem entrar sem conta em mundos da rede local, como o Minecraft já faz com quem clica em
 * um mundo da lista. Quem decide se ele entra continua sendo o mundo. Só para a pasta de jogo do Golem, nunca
 * a de uma pessoa, e antes de abrir o jogo.
 */
export async function prepararJogoParaLan(pasta: string): Promise<void> {
	const guard = (existsSync(LIBS) ? await readdir(LIBS) : []).find((f) => /^golem-guard-[\d.]+\.jar$/.test(f));
	if (!guard) throw new Error("golem-guard não compilado");
	const mods = join(pasta, "mods");
	await mkdir(mods, { recursive: true });
	await mkdir(join(pasta, "config"), { recursive: true });
	for (const f of await readdir(mods)) if (/^golem-guard-.*\.jar$/.test(f)) await rm(join(mods, f));
	await copyFile(join(LIBS, guard), join(mods, guard));
	await writeFile(join(pasta, "config", "golem-guard.json"), JSON.stringify({ golems: [], owners: [], joinLanWithoutAccount: true }));
}

const CONTA = "Este mundo só aceita quem tem conta do Minecraft, e o Golem não tem. Mundos abertos com “Abrir para a LAN” aceitam; servidores que conferem contas, não.";
const RECUSAS: readonly (readonly [RegExp, string])[] = [
	[/unverified_username|authservers_down|loginFailedInfo/, CONTA],
	[/name_taken|duplicate_login/, "Já há um jogador com o nome do Golem neste mundo."],
	[/not_whitelisted/, "Este mundo só aceita os jogadores de uma lista, e o Golem não está nela."],
	[/server_full/, "Este mundo está cheio."],
	[/outdated|incompatible/, "Este mundo é de outra versão do Minecraft. O Golem joga na 26.4.1."],
	[/server_shutdown|Server closed|Connection reset|Connection Lost|forcibly closed|reason: Disconnected|End of stream/i, "O mundo foi fechado por quem o abriu."],
	[/Connection refused|timed out|Couldn't connect|No route/i, "Não consegui chegar a este mundo. Veja se ele ainda está aberto; se estiver em outro computador, o Firewall do Windows de lá pode estar bloqueando o Minecraft."],
];

/** A última recusa que o jogo do Golem anotou no log dele, em palavras simples. */
export function motivoDaRecusa(pastaDoJogo: string): { conta: boolean; frase: string } | undefined {
	let log: string;
	try { log = readFileSync(join(pastaDoJogo, "logs", "latest.log"), "utf8"); } catch { return undefined; }
	const linhas = log.split(/\r?\n/).filter((l) => /ENTROU \[[\w.]*\]|Couldn't connect to server|Client disconnected with reason: /.test(l));
	const ultima = linhas.at(-1);
	if (ultima === undefined) return undefined;
	const frase = RECUSAS.find(([r]) => r.test(ultima))?.[1];
	if (frase) return { conta: frase === CONTA, frase };
	const texto = limparNome(/(?:ENTROU \[[\w.]*\]|with reason:|to server) ?(.*)$/.exec(ultima)?.[1] ?? "");
	return { conta: false, frase: `O mundo não deixou o Golem entrar: ${texto}` };
}

/** Para chamar enquanto se espera ele entrar: diz logo por que não vai entrar. `undefined`: ainda está tentando, ou já entrou. */
export async function recusado(ponte: Ponte, pastaDoJogo: string): Promise<{ conta: boolean; frase: string } | undefined> {
	const tela = await ponte.chamar<{ screen?: string }>("screen.get").catch(() => undefined);
	if (tela?.screen !== "disconnected") return undefined;
	return motivoDaRecusa(pastaDoJogo) ?? { conta: false, frase: "O jogo do Golem não conseguiu entrar neste mundo." };
}

/**
 * O UUID de um jogador que esteja a até 128 blocos do Golem. Quem joga sem conta tem sempre o mesmo, que sai do
 * nome; o de quem tem conta só dá para ligar ao nome se o Golem estiver vendo a pessoa.
 */
export async function uuidDoDono(ponte: Ponte, nome: string): Promise<string | undefined> {
	const { entities } = await ponte.chamar<{ entities: { uuid: string }[] }>("perception.entities", { radius: 128, kinds: ["player"] });
	const semConta = uuidOffline(nome);
	if (entities.some((e) => e.uuid === semConta)) return semConta;
	if (entities.length === 0) return undefined;
	const vista = await ponte.chamar<{ entities: { name?: string; uuid: string; type: string }[] }>("vision.describeScene", { maxDistance: 128, rayColumns: 1, rayRows: 1 });
	// Um bicho batizado com o nome do dono não vale.
	return vista.entities.find((e) => e.type === "minecraft:player" && e.name === nome)?.uuid;
}

/**
 * O mundo tem o golem-guard cuidando deste Golem? Só com o Golem já lá dentro. Ele pede `/golem`, que não é
 * dele: o guard responde que negou, e sem o guard o jogo diz que o comando não existe. Ninguém mais vê.
 */
export async function temGuard(ponte: Ponte): Promise<boolean> {
	const { ultimo } = await ponte.eventos(0, []);
	await ponte.chamar("chat.send", { message: "/golem" });
	for (const fim = Date.now() + 4_000; Date.now() < fim; await esperar(200)) {
		const { eventos } = await ponte.eventos(ultimo, ["system_message"]);
		for (const e of eventos) {
			if (String(e.data.text).startsWith("[golem-guard] negado: ")) return true;
			if (/<--\[|Unknown or incomplete command/.test(String(e.data.text))) return false;
		}
	}
	return false;
}

const LEMBRADOS = "mundos-da-lan.json";
/**
 * A memória do Golem tem o nome do endereço do mundo, embaralhado, e a porta muda a cada vez que alguém abre o mundo
 * para a LAN. Antes de ligar o Golem, leva a memória que ele tinha do mundo com este nome para o endereço de agora.
 */
export async function trazerMemoria(ponte: Ponte, pastaDoGolem: string, nomeDoMundo: string): Promise<boolean> {
	// Como `CorpoMcpFabric.mundo`.
	const agora = String((await ponte.chamar<{ worldId: string }>("session.info")).worldId).replace(/[^\w-]+/g, "_");
	const mundos = join(pastaDoGolem, "mundos");
	const anotados = join(pastaDoGolem, LEMBRADOS);
	let nomes: Record<string, string> = {};
	try { nomes = JSON.parse(readFileSync(anotados, "utf8")) as Record<string, string>; } catch { /* É o primeiro. */ }
	const tem = (id: string) => existsSync(join(mundos, `${id}.db`));
	/** O arquivo, o que o SQLite deixa ao lado dele e as cópias de segurança. */
	const mudar = async (id: string, novo: string) => {
		for (const f of await readdir(mundos)) if (f.startsWith(`${id}.db`)) await rename(join(mundos, f), join(mundos, novo + f.slice(id.length)));
	};
	const antes = Object.hasOwn(nomes, nomeDoMundo) && /^[\w-]+$/.test(nomes[nomeDoMundo]!) ? nomes[nomeDoMundo]! : undefined;
	const trazer = antes !== undefined && antes !== agora && tem(antes);
	// Esta porta já foi de outro mundo: a memória dele sai daqui e espera por ele.
	const outro = Object.keys(nomes).find((n) => n !== nomeDoMundo && nomes[n] === agora);
	if (outro !== undefined) nomes[outro] = `lan-${createHash("sha256").update(outro).digest("hex").slice(0, 16)}`;
	if (tem(agora) && (outro !== undefined || trazer)) await mudar(agora, outro === undefined ? `lan-sem-nome-${Date.now()}` : nomes[outro]!);
	if (trazer) await mudar(antes, agora);
	await mkdir(pastaDoGolem, { recursive: true });
	await writeFile(anotados, JSON.stringify({ ...nomes, [nomeDoMundo]: agora }, null, "\t"));
	return trazer;
}
