import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type ConfigIA, lerConfigIA, lerUso } from "@golem/cerebro";
import type { CursorDoMapa } from "@golem/memoria";
import { seedDoMundo as seedDaqui } from "@golem/atlas";
import type { ArquivoDaPorta } from "../../golem/src/porta.ts";
import type { Camera } from "./cameras.ts";
import { type Casa, mudarModo } from "./casa.ts";
import { CHAVE, comSeed, escreverConfig, type IA, iaDoGolem, lerIA, nomeValido, salvarEscolhas, seedDoMundo } from "./configuracao.ts";
import { Construcoes, type OpcoesDasConstrucoes } from "./construcoes.ts";
import { type De, gastos, type Periodo, usoDeCada } from "./gastos.ts";
import { acesso, guardarChave, temChave, testar } from "./ia.ts";
import { acharAlvo, CASA, Mapa } from "./mapa.ts";
import { conferirSeed, mundoDoServidor, Previsao, seedDoTeste } from "./previsao.ts";
import { socorros } from "./socorros.ts";
import type { Acoes } from "./tela.ts";

export interface MundoNaLan { nome: string; endereco: string; daqui: boolean }
/** Os olhos do programa: os jogos abertos aqui e os mundos abertos na rede. */
export interface Olhos {
	cameras: { listar(): Promise<Camera[]>; foto(id: string, largura: number): Promise<Buffer | undefined>; esconder(sim: boolean): void };
	lan: { mundos(): MundoNaLan[] };
}

/** Um IPv4 com a porta. Vai para a linha de comando do jogo: nada além disso passa. */
export function lerEndereco(texto: unknown): string {
	const [, ip, porta] = /^\s*(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})\s*$/.exec(String(texto)) ?? [];
	if (!ip || ip.split(".").some((n) => Number(n) > 255) || Number(porta) < 1 || Number(porta) > 65535) throw new Error("escreva o endereço com a porta, como 192.168.0.10:54321");
	return `${ip.split(".").map(Number).join(".")}:${Number(porta)}`;
}

const valoresDe = ({ modelos, esforco, prazos, tetos }: ConfigIA) => ({ modelos, esforco, prazos, tetos });

/** O que a janela pode pedir. `abrir` mostra um endereço em outra janela; `chave` só muda nos testes. */
export function montarAcoes(casa: Casa, { cameras, lan }: Olhos, abrir: (url: string) => void, chave = CHAVE, cerebro?: OpcoesDasConstrucoes["cerebro"]): Acoes {
	const { dados, raiz } = casa.pastas;
	const texto = (v: unknown) => (typeof v === "string" ? v : undefined);
	const olhar = () => { if (casa.propria) cameras.esconder(casa.escolhas.esconder); };
	// Desde já: pode haver jogos de teste abertos antes de ligar o primeiro Golem.
	if (casa.escolhas.esconder) olhar();
	const salvarIA = (ia: IA) => {
		if (!casa.propria) throw new Error("o seu data/golem.json foi escrito à mão, e eu não mexo nele: mude o campo \"ia\" lá");
		const e = { ...casa.escolhas, ia };
		// O arquivo do Golem só existe depois do nome. Ligar escreve o que faltar.
		if (e.dono === undefined) salvarEscolhas(dados, e);
		else escreverConfig(casa.pastas, { ...e, dono: e.dono }, chave);
	};
	/** O campo "ia" que uma pessoa escreveu. Sem ele, o Golem não usa a IA. */
	const iaDaPessoa = () => {
		const { ia } = JSON.parse(readFileSync(join(dados, "golem.json"), "utf8")) as { ia?: unknown };
		return lerConfigIA(ia ?? { ligada: false });
	};
	const obras = new Construcoes({
		pasta: casa.pastas.construcoes ?? join(raiz, "construcoes"), dados, jar: () => casa.jar, ia: () => (casa.propria ? iaDoGolem(casa.escolhas.ia, chave).config : iaDaPessoa()), ...(cerebro ? { cerebro } : {}),
	});
	const mapa = new Mapa(casa, new Previsao({
		pasta: join(dados, "atlas"), jar: () => casa.jar,
		seedDe: (m) => (m === CASA ? seedDaqui({ escrita: seedDoMundo(casa.escolhas), mundo: casa.escolhas.lan ? undefined : mundoDoServidor(join(casa.pastas.casa, "servidor")) }) : seedDoTeste(join(raiz, "run", "teste"), m)),
	}));
	const lerCursor = (v: unknown): CursorDoMapa | undefined => {
		if (v === undefined) return undefined;
		const { pedacos, lugares, bichos } = JSON.parse(String(v)) as CursorDoMapa;
		if (![pedacos, lugares, bichos].every(Number.isSafeInteger)) throw new Error("não entendi desde quando");
		return { pedacos, lugares, bichos };
	};
	const DIMENSAO = /^\w{1,40}$/;
	const qual = (id: unknown): string => { if (typeof id !== "string") throw new Error("falta dizer qual construção"); return id; };
	return {
		"GET /construcoes": () => obras.listar(),
		"GET /construcao": ({ id }) => obras.abrir(qual(id)),
		"GET /construcao/foto": ({ id, vista }) => obras.foto(qual(id), qual(vista)),
		// Desenhar leva minutos: a tela acompanha pela lista.
		"POST /construcao/pedir": ({ id, frase }) => obras.pedir(frase, texto(id)),
		"POST /construcao/cancelar": () => obras.cancelar(),
		"POST /construcao/desfazer": ({ id }) => obras.desfazer(qual(id)),
		"POST /construcao/apagar": ({ id }) => obras.apagar(qual(id)),
		"GET /mapa/mundos": () => mapa.mundos(),
		"GET /mapa/ler": ({ mundo, dimensao = "overworld", desde, nomes }) => {
			if (typeof mundo !== "string" || typeof dimensao !== "string" || !DIMENSAO.test(dimensao)) throw new Error("falta dizer qual mapa");
			return mapa.ler({ mundo, dimensao, desde: lerCursor(desde), nomes: Math.max(0, Math.trunc(Number(nomes)) || 0) });
		},
		"GET /mapa/alvo": ({ frase }) => {
			const a = acharAlvo(texto(frase) ?? "");
			if (!a) throw new Error("não conheço isso; tente areia, lã, ferro ou floresta");
			return a;
		},
		"POST /mapa/previsto": ({ mundo, dimensao = "overworld", ids, perto, celulas }) => {
			const inteiros = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(Number.isSafeInteger);
			const p = perto as { x?: unknown; z?: unknown } | undefined;
			if (typeof mundo !== "string" || typeof dimensao !== "string" || !DIMENSAO.test(dimensao)) throw new Error("falta dizer qual mapa");
			return mapa.previsto({ mundo, dimensao, ...(Array.isArray(ids) ? { ids: ids.filter((i) => typeof i === "string") } : {}), ...(Number.isFinite(p?.x) && Number.isFinite(p?.z) ? { perto: { x: Number(p!.x), z: Number(p!.z) } } : {}), ...(Array.isArray(celulas) ? { celulas: celulas.filter(inteiros) } : {}) });
		},
		"GET /socorros": ({ de }) => {
			if (de !== "golem" && de !== "testes") throw new Error("falta dizer de quem");
			return socorros(de, casa.pastas);
		},
		// Vale quando os Golems religarem: a seed vai na configuração deles.
		"POST /seed": ({ seed }) => {
			if (!casa.propria) throw new Error("o seu data/golem.json foi escrito à mão, e eu não mexo nele");
			salvarEscolhas(dados, comSeed(casa.escolhas, conferirSeed(seed)));
		},
		"GET /estado": async () => {
			const { dono, amigos = [], ia, esconder, modpack } = casa.escolhas;
			return { ...await casa.estado(), dono, amigos, esconder, modpack, seed: seedDoMundo(casa.escolhas) ?? "", eula: casa.eula, java: casa.java !== undefined, comIA: casa.propria ? ia.escolha !== "desligada" : iaDaPessoa().ligada };
		},
		"POST /dono": ({ nome, amigos = casa.escolhas.amigos ?? [] }) => {
			if (!nomeValido(nome)) throw new Error("o nome do Minecraft tem de 3 a 16 letras, números ou _, e não pode ser Golem");
			if (!Array.isArray(amigos) || amigos.length > 8) throw new Error("dá para ter até 8 pessoas mandando junto com você");
			const errado = amigos.find((a) => !nomeValido(a));
			if (errado !== undefined) throw new Error(`"${String(errado).slice(0, 20)}" não é um nome do Minecraft: são de 3 a 16 letras, números ou _`);
			const unicos = [...new Map((amigos as string[]).filter((a) => a.toLowerCase() !== nome.toLowerCase()).map((a) => [a.toLowerCase(), a])).values()];
			// Religar leva alguns segundos: a tela acompanha pelas luzes.
			casa.mudarDonos(nome, unicos).catch((e) => console.error(e));
		},
		"POST /eula": ({ aceito }) => {
			if (aceito !== true) throw new Error("sem aceitar, o mundo não abre");
			casa.aceitarEula();
		},
		// Ligar leva minutos: a tela acompanha pelas luzes.
		"POST /ligar": () => {
			const e = casa.escolhas;
			// A porta muda cada vez que alguém abre o mundo para a rede; o nome, não.
			const agora = e.lan && lan.mundos().find((m) => m.nome === e.lan!.nome);
			if (agora && agora.endereco !== e.lan!.endereco) salvarEscolhas(dados, { ...e, lan: { nome: agora.nome, endereco: agora.endereco } });
			olhar();
			casa.ligar().catch((erro) => console.error(erro));
		},
		"POST /golems": ({ quantos }) => {
			olhar();
			casa.mudarQuantos(Number(quantos)).catch((e) => console.error(e));
		},
		"GET /lan": () => ({ mundos: lan.mundos() }),
		"POST /lugar": ({ lan: novo }) => {
			if (casa.ocupada) throw new Error("desligue tudo antes de trocar de mundo");
			const { lan: _, ...e } = casa.escolhas;
			if (novo === undefined) return salvarEscolhas(dados, e);
			const { nome, endereco } = novo as { nome?: unknown; endereco?: unknown };
			const certo = lerEndereco(endereco);
			salvarEscolhas(dados, { ...e, lan: { nome: texto(nome)?.trim().slice(0, 80) || certo, endereco: certo } });
		},
		"POST /esconder": ({ sim }) => {
			salvarEscolhas(dados, { ...casa.escolhas, esconder: sim === true });
			cameras.esconder(sim === true);
		},
		// Vale para o próximo jogo que abrir: os mods só entram com ele fechado.
		"POST /modpack": ({ sim }) => salvarEscolhas(dados, { ...casa.escolhas, modpack: sim === true }),
		"GET /cameras": async () => ({ cameras: (await cameras.listar()).filter((c) => !c.casa || c.endereco === undefined || c.endereco === casa.endereco) }),
		"GET /camera": async ({ id, largura }) => {
			const foto = await cameras.foto(texto(id) ?? "", Number(largura));
			if (!foto) throw new Error("sem imagem agora");
			return foto;
		},
		"POST /desligar": () => { casa.desligar().catch((e) => console.error(e)); },
		"POST /religar": () => { casa.religarGolem().catch((e) => console.error(e)); },
		"POST /modo": async ({ modo }) => {
			if (modo !== "autonomo" && modo !== "ajudante") throw new Error("o modo é autônomo ou ajudante");
			await mudarModo(casa, modo);
		},
		"POST /pedir": async ({ frase, para }) => {
			if (typeof frase !== "string" || !frase.trim()) throw new Error("escreva o pedido");
			return { respostas: await casa.conversar(frase, texto(para) ?? casa.nomes[0]!) };
		},
		"POST /assumir": async ({ nome, sim }) => {
			if (typeof nome !== "string" || typeof sim !== "boolean") throw new Error("falta dizer qual Golem");
			await casa.assumir(nome, sim);
		},
		"POST /usar": ({ nome, e }) => {
			if (typeof nome !== "string" || !Array.isArray(e) || e.length > 200) throw new Error("não entendi essas teclas");
			return casa.usar(nome, e);
		},
		"POST /painel": ({ de }) => {
			const { endereco, token } = JSON.parse(readFileSync(casa.portaDe(texto(de) ?? casa.nomes[0]!), "utf8")) as ArquivoDaPorta;
			abrir(`${endereco}/#${token}`);
		},
		"GET /ia": () => {
			if (!casa.propria) {
				const c = iaDaPessoa();
				return { propria: false, ligada: c.ligada, tipo: c.plano ? "plano" : c.servico ? "servico" : "api", valores: valoresDe(c) };
			}
			const { ia } = casa.escolhas;
			// Da chave, só que ela existe.
			return { propria: true, ia, valores: valoresDe(iaDoGolem({ ...ia, escolha: "plano" }, chave).config), chave: temChave(chave) };
		},
		"GET /ia/acesso": async () => {
			const chegar = (c: ConfigIA) => acesso(c).then((a) => (a.ok ? { ok: true } : { ok: false, motivo: a.detalhe }));
			if (!casa.propria) {
				const c = iaDaPessoa();
				return { api: c.ligada ? await chegar(c) : { ok: false, motivo: "desligada" } };
			}
			const { ia } = casa.escolhas;
			const [plano, servico] = await Promise.all([
				chegar(iaDoGolem({ ...ia, escolha: "plano" }, chave).config),
				!ia.servico ? { ok: false, motivo: "falta preencher" } : !temChave(chave) ? { ok: false, motivo: "falta a chave" } : chegar(iaDoGolem({ ...ia, escolha: "servico" }, chave).config),
			]);
			return { plano, servico };
		},
		"POST /ia": ({ ia }) => salvarIA(lerIA(ia)),
		"POST /ia/chave": ({ chave: nova }) => guardarChave(nova, chave),
		"POST /ia/testar": ({ ia }) => testar(casa.propria ? iaDoGolem(lerIA(ia), chave).config : iaDaPessoa(), { dados, jar: casa.jar }),
		// Sem as frases do botão Testar, que não são do Golem.
		"GET /decisoes": ({ de }) => {
			const nome = texto(de) ?? casa.nomes[0];
			const arquivo = usoDeCada(dados).find(([n]) => n === nome)?.[1];
			return { ultimas: arquivo ? lerUso(arquivo).slice(-12).reverse() : [] };
		},
		"GET /gastos": ({ de, periodo }) => {
			if ((de !== "golem" && de !== "testes") || !["hoje", "semana", "tudo"].includes(periodo as string)) throw new Error("período desconhecido");
			return gastos(de as De, periodo as Periodo, casa.pastas);
		},
	};
}
