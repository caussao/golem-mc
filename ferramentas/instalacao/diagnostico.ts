/**
 * O diagnóstico: diz o que funciona e o que não funciona, com o jogo aberto. Só lê: não escreve arquivos, não manda
 * nada no chat e não move o Golem. Nenhuma linha leva token, chave ou trecho de arquivo de configuração.
 */
import { accessSync, closeSync, constants, existsSync, openSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { lerConfigIA, type Servico } from "@golem/cerebro";
import { ErroDaPonte, Ponte } from "@golem/corpo";
import { type Acesso, contasDoServidor, eObjeto, JAR_DO_SERVIDOR, lerJson, lerUuid, MCPFABRIC, MINECRAFT, type Objeto, servidorEm } from "./pecas.ts";

export interface Item { estado: "ok" | "aviso" | "falha"; nome: string; detalhe: string; conserto?: string }

export interface Opcoes {
	raiz: string;
	/** `data/golem.json`, ou outro. */
	config: string;
	acessoIA(modelos: readonly string[], opcoes?: { servico?: Servico; plano?: true }): Promise<Acesso>;
}

/** Os mesmos que `Ponte.conferir` recusa; um teste confere. */
export const PROIBIDOS = ["world_write", "command", "players_admin", "ui", "supervised", "devtools"];
const NECESSARIOS = ["control", "interact", "inventory", "navigation", "containers", "perception", "chat", "events"];
const INSTALAR = "rode npm run instalar";
const erroLimpo = (e: unknown) => (e instanceof ErroDaPonte ? e.codigo : "erro inesperado");

export const emLinha = (i: Item) =>
	`${{ ok: "[ok]   ", aviso: "[aviso]", falha: "[FALHA]" }[i.estado]} ${i.nome}: ${i.detalhe}.${i.conserto ? ` Conserto: ${i.conserto}.` : ""}`;

/** Lê uma regra liga-desliga do arquivo de regras do mundo. `undefined` se ela não estiver lá. */
export function regraDoMundo(arquivo: string, regra: string): boolean | undefined {
	try {
		const dados = gunzipSync(readFileSync(arquivo));
		const nome = Buffer.from(`minecraft:${regra}`);
		// No formato do jogo: tipo (1 = um byte), tamanho do nome, nome, valor.
		const onde = dados.indexOf(Buffer.concat([Buffer.from([1, nome.length >> 8, nome.length & 255]), nome]));
		return onde < 0 ? undefined : dados[onde + 3 + nome.length] === 1;
	} catch {
		return undefined;
	}
}

export async function diagnosticar(o: Opcoes): Promise<Item[]> {
	const itens: Item[] = [];
	const ok = (nome: string, detalhe: string) => { itens.push({ estado: "ok", nome, detalhe }); };
	const aviso = (nome: string, detalhe: string, conserto?: string) => { itens.push({ estado: "aviso", nome, detalhe, ...(conserto ? { conserto } : {}) }); };
	const falha = (nome: string, detalhe: string, conserto: string) => { itens.push({ estado: "falha", nome, detalhe, conserto }); };

	const lido = lerJson(o.config);
	const config: Objeto = eObjeto(lido.valor) ? lido.valor : {};
	const donos = (Array.isArray(config.donos) ? config.donos.filter(eObjeto) : []).map((d) => ({ nome: String(d.nome), uuid: lerUuid(d.uuid) }));
	const golem = typeof config.golem === "string" ? config.golem : "";
	if (lido.estado === "falta") falha("Configuração", "data/golem.json ainda não existe", INSTALAR);
	else if (lido.estado === "estragado") falha("Configuração", "data/golem.json está estragado: não é um JSON válido", `${INSTALAR}; ele guarda o antigo e cria outro`);
	else if (typeof config.ponte !== "string" || !golem || donos.length === 0 || donos.some((d) => !d.uuid)) falha("Configuração", "data/golem.json está incompleto (precisa de ponte, golem e donos com nome e uuid)", INSTALAR);
	else ok("Configuração", `o Golem é ${golem} e obedece a ${donos.map((d) => d.nome).join(", ")}`);

	const ponte = await conferirPonte();
	const daqui = config.jogo === undefined;
	const conta = contasDoServidor(o.raiz).get(golem.toLowerCase());
	await conferirPermissoes();
	await conferirGuard();
	conferirInventario();
	conferirReceitas();
	conferirMemoria();
	await conferirIA();
	return itens;

	async function conferirPonte(): Promise<Ponte | undefined> {
		if (typeof config.ponte !== "string") return void aviso("Ponte com o jogo", "não dá para conferir sem a configuração");
		const { estado, valor } = lerJson(resolve(o.raiz, config.ponte));
		if (estado === "falta") return void falha("Ponte com o jogo", "não achei a configuração do MCPFabric na pasta do jogo do Golem", INSTALAR);
		if (estado === "estragado" || !eObjeto(valor)) return void falha("Ponte com o jogo", "a configuração do MCPFabric está estragada: não é um JSON válido", INSTALAR);
		if (typeof valor.port !== "number" || typeof valor.token !== "string" || !valor.token) {
			return void falha("Ponte com o jogo", "o MCPFabric ainda não criou o token dele", "abra o jogo do Golem uma vez, com os mods, e confira de novo");
		}
		const p = new Ponte(`http://127.0.0.1:${valor.port}`, valor.token, 5_000);
		let status: Objeto;
		try {
			status = await p.chamar<Objeto>("info.status");
		} catch (e) {
			const codigo = erroLimpo(e);
			if (codigo === "inacessivel") falha("Ponte com o jogo", `nada respondeu na porta ${valor.port}`, "abra o jogo do Golem no launcher. Se já está aberto, confira se é a instalação com os mods");
			else if (codigo === "unauthorized") falha("Ponte com o jogo", `a porta ${valor.port} respondeu, mas recusou o token: deve ser outro jogo aberto`, "feche os dois jogos e abra primeiro o do Golem");
			else falha("Ponte com o jogo", `a porta ${valor.port} respondeu de um jeito estranho (${codigo})`, "feche o que mais usa essa porta e reabra o jogo do Golem");
			return undefined;
		}
		if (status.aiPaused === true) aviso("Ponte com o jogo", "responde, mas o controle automático está pausado", "devolva o controle na janela do jogo do Golem");
		else ok("Ponte com o jogo", `responde na porta ${valor.port}`);

		if (status.minecraftVersion !== MINECRAFT) falha("Versões", `o jogo aberto é o Minecraft ${String(status.minecraftVersion)}`, `abra a instalação com o Minecraft ${MINECRAFT}`);
		else if (status.modVersion !== MCPFABRIC.versao && status.modVersion !== MCPFABRIC.versao.split("+")[0]) aviso("Versões", `Minecraft ${MINECRAFT} e MCPFabric ${String(status.modVersion)}; o testado é o ${MCPFABRIC.versao}`, INSTALAR);
		else ok("Versões", `Minecraft ${MINECRAFT} e MCPFabric ${String(status.modVersion)}`);

		try {
			const s = await p.chamar<{ player?: unknown; kind?: unknown }>("session.info");
			if (s.player !== golem) falha("Jogador", `o jogo aberto é o de ${String(s.player)}, não o de ${golem || "ninguém configurado"}`, "abra o jogo com a conta do Golem");
			else if (s.kind !== "multiplayer") falha("Jogador", `${golem} está em um mundo só dele`, "saia desse mundo e entre no servidor");
			else ok("Jogador", `${golem} está no servidor`);
		} catch (e) {
			falha("Jogador", `o jogo está aberto, mas fora de um mundo (${erroLimpo(e)})`, "entre no servidor com a conta do Golem");
		}
		return p;
	}

	async function conferirPermissoes(): Promise<void> {
		const nome = "Permissões";
		if (!ponte) return aviso(nome, "não dá para conferir sem a ponte");
		try {
			const { groups } = await ponte.chamar<{ groups: Record<string, boolean> }>("info.capabilities");
			const sobram = PROIBIDOS.filter((g) => groups[g]);
			const faltam = NECESSARIOS.filter((g) => groups[g] === false);
			if (sobram.length > 0) return falha(nome, `o MCPFabric tem poderes que o Golem não pode ter (${sobram.join(", ")})`, `${INSTALAR} e reabra o jogo dele`);
			if (faltam.length > 0) return falha(nome, `o MCPFabric está com partes desligadas (${faltam.join(", ")})`, `${INSTALAR} e reabra o jogo dele`);
		} catch (e) {
			return falha(nome, `a ponte não disse o que pode fazer (${erroLimpo(e)})`, "reabra o jogo do Golem");
		}
		const ops = daqui ? lerJson(servidorEm(o.raiz, "ops.json")).valor : undefined;
		if (Array.isArray(ops) && ops.some((x) => eObjeto(x) && String(x.name).toLowerCase() === golem.toLowerCase())) return aviso(nome, `${golem} é OP no servidor, e não precisa ser`, `digite no console do servidor: deop ${golem}`);
		const modo = await ponte.chamar<{ gameMode?: unknown }>("player.getState").then((e) => e.gameMode, () => undefined);
		if (modo !== undefined && modo !== "survival") return aviso(nome, `só as necessárias, mas ele está no modo ${String(modo)}`, `digite no console do servidor: gamemode survival ${golem}`);
		ok(nome, "só as necessárias");
	}

	async function conferirGuard(): Promise<void> {
		const nome = "golem-guard";
		// O guard só fala quando o Golem usa um comando. Se falou há pouco, é a melhor prova.
		const falou = await ponte?.eventos(0, ["system_message"]).then(({ eventos }) => eventos.some((e) => String(e.data.text).startsWith("[golem-guard] ")), () => false) ?? false;
		if (!daqui) {
			if (falou) return config.guard === true ? ok(nome, "respondeu ao Golem há pouco") : aviso(nome, "o servidor tem, mas data/golem.json não diz", 'acrescente "guard": true em data/golem.json');
			return config.guard === true ? aviso(nome, "a configuração diz que o servidor tem, mas daqui não dá para confirmar", "peça a quem cuida do servidor para conferir a pasta mods dele")
				: aviso(nome, "este servidor está sem ele: /golem e o /tp do Golem não funcionam; @golem no chat funciona");
		}
		const mods = servidorEm(o.raiz, "mods");
		if (!existsSync(mods) || !readdirSync(mods).some((f) => /^golem-guard-.*\.jar$/.test(f))) return falha(nome, "não está no servidor deste projeto", "ligue o servidor com npm run servidor, que ele é copiado sozinho");
		const { estado, valor } = lerJson(servidorEm(o.raiz, "config", "golem-guard.json"));
		if (estado === "estragado") return falha(nome, "a configuração dele está estragada, e o servidor não abre assim", INSTALAR);
		const lista = (v: unknown) => (Array.isArray(v) ? v.map(lerUuid) : []);
		const g: Objeto = eObjeto(valor) ? valor : {};
		if (!conta || !lista(g.golems).includes(conta.uuid)) return falha(nome, `está no servidor, mas não sabe que ${golem || "o Golem"} é o Golem`, `${INSTALAR} e reinicie o servidor`);
		const fora = donos.filter((d) => !lista(g.owners).includes(d.uuid));
		if (fora.length > 0) return aviso(nome, `protege ${golem}, mas ${fora.map((d) => d.nome).join(", ")} não pode usar /golem`, `${INSTALAR} e reinicie o servidor`);
		if (config.guard !== true) return aviso(nome, "está no servidor, mas data/golem.json não diz", INSTALAR);
		ok(nome, falou ? "respondeu ao Golem há pouco" : `instalado, com ${golem} e os donos certos`);
	}

	function conferirInventario(): void {
		const nome = "Guardar o inventário ao morrer";
		if (!daqui) return aviso(nome, "não dá para ver de fora do servidor", "peça a quem cuida dele para digitar: gamerule keep_inventory true");
		let mundo = "world";
		try {
			mundo = /^level-name=(.+)$/m.exec(readFileSync(servidorEm(o.raiz, "server.properties"), "utf8"))?.[1]?.trim() ?? mundo;
		} catch { /* o servidor ainda não foi ligado */ }
		const regra = regraDoMundo(servidorEm(o.raiz, mundo, "data", "minecraft", "game_rules.dat"), "keep_inventory");
		if (regra === undefined) aviso(nome, "o mundo do servidor ainda não existe ou não foi salvo", "ligue o servidor com npm run servidor");
		else if (regra) ok(nome, "ligado");
		else falha(nome, "desligado na última vez que o mundo foi salvo", "digite no console do servidor: gamerule keep_inventory true");
	}

	function conferirReceitas(): void {
		const jar = typeof config.jogo === "string" ? resolve(o.raiz, config.jogo) : servidorEm(o.raiz, ...JAR_DO_SERVIDOR);
		if (existsSync(jar)) ok("Receitas do jogo", `lidas do Minecraft ${MINECRAFT}`);
		else falha("Receitas do jogo", `não achei o arquivo do Minecraft ${MINECRAFT} de onde elas saem`, daqui ? "ligue o servidor uma vez com npm run servidor" : INSTALAR);
	}

	/** Abre para escrita sem escrever: basta para o sistema dizer se deixaria. */
	function conferirMemoria(): void {
		const mundos = join(o.raiz, "data", "mundos");
		let pasta = mundos;
		while (!existsSync(pasta) && dirname(pasta) !== pasta) pasta = dirname(pasta);
		try {
			accessSync(pasta, constants.W_OK);
			const arquivos = existsSync(mundos) ? readdirSync(mundos).filter((f) => f.endsWith(".db")) : [];
			for (const f of arquivos) closeSync(openSync(join(mundos, f), "r+"));
			ok("Memória", arquivos.length > 0 ? `pode ser gravada (${arquivos.length} ${arquivos.length === 1 ? "mundo" : "mundos"} em data/mundos)` : "ainda vazia; será criada em data/mundos");
		} catch (e) {
			falha("Memória", `não posso gravar em data/mundos (${(e as NodeJS.ErrnoException).code ?? "erro"})`, "tire a pasta do projeto de lugares protegidos, como Arquivos de Programas, e veja se os arquivos não são só de leitura");
		}
	}

	async function conferirIA(): Promise<void> {
		if (config.ia === undefined) return ok("IA", "desligada por escolha; as frases comuns funcionam. Para ligar: npm run instalar -- --ia");
		let ia;
		try {
			ia = lerConfigIA(config.ia);
		} catch {
			return falha("IA", 'o campo "ia" de data/golem.json tem um valor errado', "veja o formato em docs/INSTALACAO.md");
		}
		if (!ia.ligada) return ok("IA", "desligada em data/golem.json");
		const acesso = await o.acessoIA(Object.values(ia.modelos), { ...(ia.servico ? { servico: ia.servico } : {}), ...(ia.plano ? { plano: ia.plano } : {}) });
		if (acesso.ok) return ok("IA", `com acesso, até US$ ${ia.tetos.hora} por hora e US$ ${ia.tetos.dia} por dia (não dá para ver daqui se há crédito)`);
		if (acesso.motivo === "sem-conexao") return aviso("IA", acesso.detalhe, "confira a internet e tente de novo; enquanto isso, as frases comuns funcionam");
		falha("IA", `sem acesso: ${acesso.detalhe}`, ia.plano ? "instale o Claude Code e rode: claude auth login. As frases comuns funcionam sem ela" : ia.servico ? "confira a chave e a conta no site do serviço. As frases comuns funcionam sem ela" : "npm run instalar -- --ia explica como entrar. As frases comuns funcionam sem ela");
	}
}
