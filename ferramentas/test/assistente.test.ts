import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { instalar } from "../instalacao/assistente.ts";
import { acharLoader, CLIENTE, FABRIC, LOADER, MCPFABRIC, MINECRAFT, versaoServe } from "../instalacao/pecas.ts";
import { ANA, Bancada, escrever, GOLEM, jar, lerObjeto, retrato } from "./bancada.ts";

const pasta = (b: Bancada) => [/^Pasta do jogo/, b.jogo] as const;
const NOMES = [[/^Nome da conta do Golem/, GOLEM.nome], [/^Seu nome/, ANA.nome]] as const;
const SIM = [[/Vocês vão jogar nesse/, "sim"], [/baixar agora/, "s"], [/compilar agora/, "s"], [/Posso copiar/, "s"], [/Posso criar/, "s"], [/EULA/, "sim"]] as const;
const SEM_IA = [/ligar a IA/, ""] as const;
const ENTER = [/Enter = /, ""] as const;

/** Do zero até o fim: a primeira vez, o servidor aprende as contas, a segunda vez. */
async function completa(b: Bancada): Promise<void> {
	await instalar(b.opcoes([pasta(b), ...NOMES, ...SIM]));
	b.porContas();
	assert.deepEqual((await instalar(b.opcoes([SEM_IA, ENTER]))).falta, []);
}

test("primeira instalação: copia os mods, configura e diz o próximo passo", async (t) => {
	const b = new Bancada(t);
	const { falta } = await instalar(b.opcoes([pasta(b), ...NOMES, ...SIM]));
	assert.deepEqual(readdirSync(join(b.jogo, "mods")).sort(), [FABRIC.arquivo, CLIENTE.arquivo, MCPFABRIC.arquivo].sort());
	assert.deepEqual(lerObjeto(join(b.jogo, "config", "mcpfabric.config.json")), { port: 25610, instanceName: "golem", writeDiscoveryFile: false, enableWorldWrite: false });
	assert.equal(readFileSync(join(b.raiz, "run", "servidor", "eula.txt"), "utf8"), "eula=true\n");
	assert.equal(b.compilou, 1);
	assert.equal(falta.length, 1);
	assert.match(falta[0]!, /whitelist add Barro.*whitelist add Ana/);
	assert.ok(!existsSync(join(b.raiz, "data", "golem.json")), "sem os UUIDs, o programa não abriria");
	assert.ok(b.tela.indexOf(`+ ${MCPFABRIC.arquivo}`) < b.tela.indexOf("Posso copiar?"), "a lista vem antes da pergunta");
});

test("a segunda vez completa o que faltava, e a terceira não muda nada", async (t) => {
	const b = new Bancada(t);
	await completa(b);
	assert.deepEqual(lerObjeto(join(b.raiz, "data", "golem.json")), {
		ponte: join(b.jogo, "config", "mcpfabric.config.json"), golem: GOLEM.nome, guard: true, donos: [ANA],
	});
	assert.deepEqual(lerObjeto(join(b.raiz, "run", "servidor", "config", "golem-guard.json")), { golems: [GOLEM.uuid], owners: [ANA.uuid], killCooldownSeconds: 30, tpCooldownSeconds: 10 });
	const antes = retrato(b.pasta);
	const baixou = b.baixados.length;
	assert.deepEqual((await instalar(b.opcoes([ENTER]))).falta, []);
	assert.deepEqual(retrato(b.pasta), antes);
	assert.equal(b.baixados.length, baixou);
	assert.equal(b.compilou, 1);
	assert.equal(b.perguntas.length, 3, "só confirma a pasta e os nomes");
	assert.ok(!b.perguntas.some((p) => p.includes("sim/não")));
});

test("dizendo não a tudo, nada entra na pasta do jogo", async (t) => {
	const b = new Bancada(t);
	const { falta } = await instalar(b.opcoes([pasta(b), ...NOMES, [/sim\/não/, "não"], [/^UUID/, ""]]));
	assert.ok(!existsSync(b.jogo));
	assert.deepEqual(b.baixados, []);
	assert.equal(b.compilou, 0);
	assert.deepEqual(Object.keys(retrato(b.raiz)), [join(b.raiz, "data", "instalacao.json")]);
	assert.ok(falta.length >= 4);
});

test("um arquivo diferente só é trocado com um sim, e o antigo é guardado", async (t) => {
	const b = new Bancada(t);
	await completa(b);
	const mods = join(b.jogo, "mods");
	const outro = jar("mcpfabric", MCPFABRIC.versao, "mexido");
	const velho = jar("fabric-api", "0.1.0");
	escrever(join(mods, MCPFABRIC.arquivo), outro);
	escrever(join(mods, "fabric-api-velho.jar"), velho);
	escrever(join(mods, "sodium.jar"), jar("sodium", "1"));

	const antes = retrato(b.jogo);
	const { falta } = await instalar(b.opcoes([[/Posso (trocar|tirar)/, "não"], ENTER]));
	assert.deepEqual(retrato(b.jogo), antes);
	assert.equal(falta.length, 2);
	assert.match(b.tela, /mesma versão, mas o conteúdo é outro/);

	assert.deepEqual((await instalar(b.opcoes([[/Posso (trocar|tirar)/, "sim"], ENTER]))).falta, []);
	assert.deepEqual(readdirSync(mods).sort(), [FABRIC.arquivo, CLIENTE.arquivo, MCPFABRIC.arquivo, "sodium.jar"].sort());
	const guardados = readdirSync(join(b.jogo, "mods-antigos")).map((f) => readFileSync(join(b.jogo, "mods-antigos", f)));
	assert.equal(guardados.length, 2);
	assert.ok(guardados.some((g) => g.equals(outro)) && guardados.some((g) => g.equals(velho)));
});

test("um arquivo que só tem o mesmo nome também não é sobrescrito", async (t) => {
	const b = new Bancada(t);
	escrever(join(b.jogo, "mods", CLIENTE.arquivo), "não sou um mod");
	const { falta } = await instalar(b.opcoes([pasta(b), ...NOMES, [/Posso trocar/, ""], ...SIM]));
	assert.equal(readFileSync(join(b.jogo, "mods", CLIENTE.arquivo), "utf8"), "não sou um mod");
	assert.ok(falta.some((f) => f.startsWith("golem-cliente")));
});

test("configuração que já existe: mostra a diferença, guarda o resto e nunca mostra o token", async (t) => {
	const b = new Bancada(t);
	const arquivo = join(b.jogo, "config", "mcpfabric.config.json");
	const antes = { port: 25599, token: "segredo-total", enableDevTools: true, enableCommands: true, callTimeoutMs: 8000 };
	escrever(arquivo, antes);
	await instalar(b.opcoes([pasta(b), ...NOMES, [/essas mudanças/, "não"], ...SIM]));
	assert.deepEqual(lerObjeto(arquivo), antes);
	assert.match(b.tela, /port: 25599 -> 25610/);
	await instalar(b.opcoes([[/essas mudanças/, "sim"], ENTER]));
	assert.deepEqual(lerObjeto(arquivo), { ...antes, port: 25610, enableDevTools: false, instanceName: "golem", writeDiscoveryFile: false, enableWorldWrite: false });
	assert.doesNotMatch(b.tela, /segredo-total/);

	escrever(arquivo, '{"token": "segredo-total", ');
	await instalar(b.opcoes([[/guardar esse arquivo/, "sim"], ENTER]));
	assert.equal(lerObjeto(arquivo).port, 25610);
	assert.equal(readdirSync(join(b.jogo, "config")).length, 2, "o estragado fica guardado");
	assert.doesNotMatch(b.tela, /segredo-total/);
});

test("Java errado: explica, não tenta compilar e segue com o resto", async (t) => {
	const b = new Bancada(t);
	b.porJava(21);
	const { falta } = await instalar(b.opcoes([pasta(b), ...NOMES, ...SIM]));
	assert.equal(b.compilou, 0);
	assert.ok(falta.some((f) => /Java 21, que não serve.*JDK 25.*adoptium/.test(f)));
	assert.equal(falta.filter((f) => f.includes("adoptium")).length, 1);
	assert.deepEqual(readdirSync(join(b.jogo, "mods")).sort(), [FABRIC.arquivo, MCPFABRIC.arquivo].sort());
	b.porJava(25, false);
	assert.ok((await instalar(b.opcoes([ENTER]))).falta.some((f) => f.includes("sem o compilador")));
});

test("Java certo que o servidor não acharia: diz como mostrar a ele", async (t) => {
	const b = new Bancada(t);
	const { javaPadrao: _, ...sem } = b.opcoes([pasta(b), ...NOMES, ...SIM]);
	const falta = (await instalar(sem)).falta.filter((f) => f.includes("JAVA_HOME"));
	assert.equal(falta.length, 1);
	assert.ok(falta[0]!.includes(b.java));
	assert.equal(b.compilou, 1, "para compilar, basta ter achado");
});

test("sem Fabric, ou com um antigo, diz qual instalar", async (t) => {
	const b = new Bancada(t);
	b.porLoader();
	assert.ok((await instalar(b.opcoes([pasta(b), ...NOMES, ...SIM]))).falta.some((f) => f.includes(`Não achei o Fabric Loader ${LOADER}`)));
	b.porLoader("0.18.4");
	assert.ok((await instalar(b.opcoes([ENTER]))).falta.some((f) => f.includes("0.18.4")));
	b.porLoader("0.20.10");
	assert.ok(!(await instalar(b.opcoes([ENTER]))).falta.some((f) => f.includes("Fabric Loader")));
});

test("acha o Fabric de uma instância do Prism", (t) => {
	const b = new Bancada(t);
	const jogo = join(b.pasta, "prism", "minecraft");
	mkdirSync(jogo, { recursive: true });
	escrever(join(b.pasta, "prism", "mmc-pack.json"), { components: [{ uid: "net.minecraft", version: MINECRAFT }, { uid: "net.fabricmc.fabric-loader", version: "0.20.3" }] });
	assert.deepEqual(acharLoader(jogo, join(b.pasta, "nada")), ["0.20.3"]);
	assert.ok(versaoServe("0.20.10", "0.20.9") && !versaoServe("0.19.9", "0.20.1") && versaoServe("0.20.1", "0.20.1"));
});

test("download que chega diferente do hash publicado é jogado fora", async (t) => {
	const b = new Bancada(t);
	const { falta } = await instalar(b.opcoes([pasta(b), ...NOMES, ...SIM], { baixar: async () => jar("mcpfabric", MCPFABRIC.versao, "trocado no caminho") }));
	assert.deepEqual(readdirSync(join(b.jogo, "mods")), [CLIENTE.arquivo]);
	assert.ok(!existsSync(join(b.raiz, "data", "baixados")));
	assert.equal(falta.filter((f) => f.includes("modrinth.com")).length, 2);
});

test("recusa caminhos e nomes que não servem, e avisa se a pasta é a do jogo do dono", async (t) => {
	const b = new Bancada(t);
	const caminhos = ["mods", b.raiz, b.launcher, `"${join(b.jogo, "mods")}"`];
	const nomes = ["nome com espaço", GOLEM.nome];
	const donos = [GOLEM.nome.toUpperCase(), "Ana, Beto"];
	const o = b.opcoes([]);
	const ler = o.conversa.ler;
	o.conversa.ler = async (p) => {
		await ler(p).catch(() => {});
		return /^Pasta/.test(p) ? caminhos.shift()! : /^Nome/.test(p) ? nomes.shift()! : /^Seu/.test(p) ? donos.shift()! : "não";
	};
	o.conversa.ler = ((antes) => async (p: string) => (/^UUID/.test(p) ? "" : antes(p)))(o.conversa.ler);
	await instalar(o);
	assert.deepEqual([caminhos, nomes, donos], [[], [], []]);
	assert.match(b.tela, /pasta do SEU jogo/);
	assert.equal(lerObjeto(join(b.raiz, "data", "instalacao.json")).pasta, b.jogo);
	assert.deepEqual(lerObjeto(join(b.raiz, "data", "instalacao.json")).donos, ["Ana", "Beto"]);
});

test("servidor de outra pessoa: pede o UUID do dono e usa o Minecraft do launcher", async (t) => {
	const b = new Bancada(t);
	const respostas = [pasta(b), ...NOMES, [/Vocês vão jogar nesse/, "não"], [/^UUID/, ANA.uuid.replaceAll("-", "")], [/golem-guard deste projeto/, ""], SEM_IA, ...SIM] as const;
	assert.ok((await instalar(b.opcoes(respostas))).falta.some((f) => f.includes("de onde o Golem lê as receitas")));
	const doJogo = join(b.launcher, "versions", MINECRAFT, `${MINECRAFT}.jar`);
	escrever(doJogo, "x");
	assert.deepEqual((await instalar(b.opcoes([...respostas.slice(3), ENTER]))).falta, []);
	assert.deepEqual(lerObjeto(join(b.raiz, "data", "golem.json")), { ponte: join(b.jogo, "config", "mcpfabric.config.json"), golem: GOLEM.nome, jogo: doJogo, donos: [ANA] });
	assert.ok(!existsSync(join(b.raiz, "run")), "não prepara o servidor daqui");
});

test("IA: sem acesso, explica o caminho e segue sem ela; com acesso, grava só os limites", async (t) => {
	const b = new Bancada(t);
	await completa(b);
	const config = join(b.raiz, "data", "golem.json");
	const quer = [[/ligar a IA/, "sim"], [/essas mudanças/, "sim"], ENTER] as const;
	assert.deepEqual((await instalar(b.opcoes(quer, { ia: true, acessoIA: async () => ({ ok: false, motivo: "sem-credencial", detalhe: "nenhuma credencial neste computador" }) }))).falta, []);
	assert.match(b.tela, /ant auth login/);
	assert.equal(lerObjeto(config).ia, undefined);
	await instalar(b.opcoes(quer, { ia: true, acessoIA: async () => ({ ok: true }) }));
	assert.deepEqual(lerObjeto(config).ia, { tetos: { hora: 1, dia: 5, vidaPropriaDia: 2 } });
});

test("o MCPFabric do assistente é o mesmo das provas", () => {
	const provas = readFileSync(join(import.meta.dirname, "..", "jogo-de-teste.ts"), "utf8");
	for (const v of [MCPFABRIC.arquivo, MCPFABRIC.url!, MCPFABRIC.sha512!]) assert.ok(provas.includes(v));
});
