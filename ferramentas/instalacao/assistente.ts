/**
 * O assistente de instalação. Pode ser rodado quantas vezes for preciso: ele olha o que já existe, faz só o que
 * falta e termina dizendo o que ainda depende da pessoa.
 *
 * Regras: nada entra na pasta do jogo sem mostrar a lista e receber um sim; nada diferente é trocado sem mostrar
 * e perguntar, e o antigo é guardado; downloads só com um sim, com o hash conferido.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
	type Acesso, acharJava, acharLoader, CLIENTE, COMO_LIGAR_IA, contasDoServidor, eObjeto, FABRIC, hash, JAR_DO_SERVIDOR, JAVA, type JavaAchado,
	lerJson, lerMod, lerUuid, LOADER, MCPFABRIC, MINECRAFT, type Objeto, type Peca, PORTA, PORTA_DO_DONO, servidorEm, versaoServe,
} from "./pecas.ts";

export interface Conversa {
	dizer(texto: string): void;
	/** Mostra a pergunta e devolve o que a pessoa digitou. */
	ler(pergunta: string): Promise<string>;
}

export interface Opcoes {
	/** Pasta do projeto. */
	raiz: string;
	conversa: Conversa;
	/** Pasta do launcher oficial, onde ficam as versões instaladas. */
	launcher: string;
	/** Pastas em que procurar o Java. */
	lugaresDoJava: readonly string[];
	/** O Java que o servidor usaria: o do JAVA_HOME ou, sem ele, o do PATH. */
	javaPadrao?: string;
	/** Pasta do jogo do Golem. Sem isto, pergunta. */
	pasta?: string;
	/** Pergunta da IA mesmo que ela já tenha sido recusada antes. */
	ia?: boolean;
	baixar(url: string): Promise<Buffer>;
	/** Compila golem-cliente e golem-guard. Rejeita se não der. */
	compilar(casaDoJava: string): Promise<void>;
	acessoIA(): Promise<Acesso>;
	agora?: () => Date;
}

/** O que a pessoa respondeu da última vez, para não perguntar de novo. Fica em `data/`, fora do repositório. */
interface Respostas { pasta?: string; golem?: string; donos?: string[]; servidorDaqui?: boolean; semIA?: boolean }

const NOME = /^\w{1,16}$/;
const TETOS = { hora: 1, dia: 5, vidaPropriaDia: 2 };
const SEGREDO = /token|key|secret|senha/i;
const mostrar = (campo: string, v: unknown) => (v === undefined ? "(não tem)" : SEGREDO.test(campo) ? "(escondido)" : JSON.stringify(v));
const texto = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** Troca o arquivo inteiro de uma vez: se faltar luz no meio, fica o antigo. */
function gravar(arquivo: string, dados: string | Buffer): void {
	mkdirSync(dirname(arquivo), { recursive: true });
	const novo = `${arquivo}.novo`;
	try {
		writeFileSync(novo, dados);
		renameSync(novo, arquivo);
	} catch (e) {
		rmSync(novo, { force: true });
		throw e;
	}
}

export async function instalar(o: Opcoes): Promise<{ falta: string[] }> {
	return new Assistente(o).rodar();
}

class Assistente {
	readonly #o: Opcoes;
	readonly #falta: string[] = [];
	readonly #respostas: Respostas;
	readonly #arquivoDeRespostas: string;
	#java: JavaAchado | undefined;
	#semJava = "";

	constructor(o: Opcoes) {
		this.#o = o;
		this.#arquivoDeRespostas = join(o.raiz, "data", "instalacao.json");
		const { valor } = lerJson(this.#arquivoDeRespostas);
		this.#respostas = eObjeto(valor) ? valor as Respostas : {};
	}

	async rodar(): Promise<{ falta: string[] }> {
		this.#dizer("Instalação do Golem", "", "Vou conferir o que já existe e fazer só o que falta. Antes de copiar ou trocar qualquer arquivo do jogo, mostro o que é e espero o seu sim.",
			"Nunca vou pedir senha, token ou chave. Ctrl+C sai a qualquer momento, e dá para rodar de novo depois.");
		this.#computador();
		const pasta = await this.#pasta();
		this.#loader(pasta);
		await this.#ondeJogam();
		await this.#mods(pasta);
		await this.#configuracaoDaPonte(pasta);
		await this.#nomes();
		await this.#servidor(pasta);
		this.#fim();
		return { falta: this.#falta };
	}

	// ---- Conversa

	#dizer(...linhas: string[]): void { for (const l of linhas) this.#o.conversa.dizer(l); }
	#titulo(t: string): void { this.#dizer("", `== ${t}`); }
	#ok(t: string): void { this.#dizer(`  [ok] ${t}`); }
	#pendente(t: string): void {
		this.#dizer(`  [falta] ${t}`);
		this.#falta.push(t);
	}

	/** Só um sim escrito vale como sim. Enter vale como não. */
	async #sim(pergunta: string): Promise<boolean> {
		for (;;) {
			const r = (await this.#o.conversa.ler(`${pergunta} (sim/não) `)).trim().toLowerCase();
			if (/^(s|sim)$/.test(r)) return true;
			if (/^(|n|nao|não)$/.test(r)) return false;
			this.#dizer("  Responda sim ou não.");
		}
	}

	async #perguntar(pergunta: string, padrao: string | undefined, ler: (r: string) => string | { erro: string }): Promise<string> {
		for (;;) {
			const r = (await this.#o.conversa.ler(`${pergunta}${padrao ? ` [Enter = ${padrao}]` : ""}: `)).trim() || padrao || "";
			const lido = ler(r);
			if (typeof lido === "string") return lido;
			this.#dizer(`  ${lido.erro}`);
		}
	}

	#lembrar(r: Respostas): void {
		Object.assign(this.#respostas, r);
		gravar(this.#arquivoDeRespostas, texto(this.#respostas));
	}

	// ---- Arquivos

	#carimbo(): string {
		return (this.#o.agora?.() ?? new Date()).toISOString().replace(/\D/g, "").slice(0, 14);
	}

	/** Tira da frente sem apagar. */
	#guardarAntigo(arquivo: string, pasta = dirname(arquivo)): string {
		mkdirSync(pasta, { recursive: true });
		let destino = join(pasta, `${basename(arquivo)}.antigo-${this.#carimbo()}`);
		for (let i = 2; existsSync(destino); i++) destino = join(pasta, `${basename(arquivo)}.antigo-${this.#carimbo()}-${i}`);
		renameSync(arquivo, destino);
		return destino;
	}

	/** Roda uma mudança na pasta do jogo. Com o jogo aberto, o Windows não deixa trocar os arquivos. */
	#mexer(oque: string, fazer: () => void): boolean {
		try {
			fazer();
			return true;
		} catch (e) {
			const codigo = (e as NodeJS.ErrnoException).code ?? "erro";
			this.#pendente(`${oque}: não consegui (${codigo}). ${["EBUSY", "EPERM", "EACCES"].includes(codigo) ? "Feche o jogo do Golem e rode este assistente de novo." : "Rode este assistente de novo."}`);
			return false;
		}
	}

	/**
	 * Põe `campos` no JSON sem mexer no resto. Arquivo novo é criado direto, a não ser com `perguntarSeNovo`; qualquer
	 * diferença em um que já existe é mostrada, e só entra com um sim. Devolve se o arquivo ficou como pedido.
	 */
	async #juntar(arquivo: string, nome: string, campos: Objeto, perguntarSeNovo = false): Promise<boolean> {
		const { estado, valor } = lerJson(arquivo);
		if (estado === "ok" && eObjeto(valor)) {
			const mudam = Object.entries(campos).filter(([c, v]) => JSON.stringify(valor[c]) !== JSON.stringify(v));
			if (mudam.length === 0) {
				this.#ok(`${nome}: nada a mudar`);
				return true;
			}
			this.#dizer(`  ${nome} já existe (${arquivo}) e precisa mudar em:`, ...mudam.map(([c, v]) => `    ${c}: ${mostrar(c, valor[c])} -> ${mostrar(c, v)}`));
			if (!(await this.#sim("  Posso fazer essas mudanças? O resto do arquivo fica como está."))) return false;
			return this.#mexer(nome, () => gravar(arquivo, texto({ ...valor, ...campos })));
		}
		if (estado !== "falta") {
			this.#dizer(`  ${nome} já existe (${arquivo}), mas está estragado: não consigo ler.`);
			if (!(await this.#sim("  Posso guardar esse arquivo com outro nome e criar um novo no lugar?"))) return false;
			return this.#mexer(nome, () => {
				this.#dizer(`  O antigo ficou em ${this.#guardarAntigo(arquivo)}`);
				gravar(arquivo, texto(campos));
			});
		}
		if (perguntarSeNovo) {
			this.#dizer(`  Vou criar ${arquivo} com:`, ...Object.entries(campos).map(([c, v]) => `    ${c}: ${mostrar(c, v)}`));
			if (!(await this.#sim("  Posso criar?"))) return false;
		}
		const criou = this.#mexer(nome, () => gravar(arquivo, texto(campos)));
		if (criou) this.#ok(`${nome}: criei ${arquivo}`);
		return criou;
	}

	// ---- Etapas

	#computador(): void {
		this.#titulo("O computador");
		this.#ok(`Node.js ${process.versions.node}`);
		const achados = acharJava(this.#o.lugaresDoJava);
		const melhor = achados[0];
		if (melhor?.versao === JAVA && melhor.completo) {
			this.#java = melhor;
			this.#ok(`Java ${JAVA} em ${melhor.casa}`);
			return;
		}
		const tem = !melhor ? "Não achei o Java." : melhor.versao !== JAVA ? `Achei o Java ${[...new Set(achados.map((j) => j.versao))].join(" e o ")}, que não serve.`
			: `O Java ${JAVA} de ${melhor.casa} veio sem o compilador.`;
		this.#semJava = `${tem} Instale o JDK ${JAVA} (Temurin) de https://adoptium.net, marcando "Set JAVA_HOME", e rode este assistente de novo. Os outros Javas podem ficar`;
		this.#dizer(`  [aviso] ${tem} Só o servidor e a compilação dos mods precisam dele; o jogo usa o do launcher.`);
	}

	/** Só vira pendência quando algo desta instalação depende do Java, e uma vez só. */
	#precisaDoJava(): boolean {
		if (this.#java) return true;
		if (!this.#falta.includes(this.#semJava)) this.#pendente(this.#semJava);
		return false;
	}

	async #pasta(): Promise<string> {
		this.#titulo("A pasta do jogo do Golem");
		const { launcher, raiz } = this.#o;
		const limpar = (r: string): string | { erro: string } => {
			let p = r.replace(/^["']|["']$/g, "").trim();
			if (!isAbsolute(p)) return { erro: "Escreva o caminho completo da pasta, como o que aparece no launcher." };
			p = resolve(p);
			if (["mods", "config"].includes(basename(p).toLowerCase())) p = dirname(p);
			// No Prism, a pasta da instância guarda a do jogo dentro.
			if (existsSync(join(p, "mmc-pack.json"))) p = ["minecraft", ".minecraft"].map((f) => join(p, f)).find((f) => existsSync(f)) ?? join(p, "minecraft");
			const dentro = relative(raiz, p);
			if (dentro === "" || (!dentro.startsWith("..") && !isAbsolute(dentro))) return { erro: "Essa é a pasta do programa. A do jogo precisa ser outra." };
			return p;
		};
		if (this.#o.pasta !== undefined) {
			const p = limpar(this.#o.pasta);
			if (typeof p !== "string") throw new Error(p.erro);
			this.#lembrar({ pasta: p });
			this.#ok(p);
			return p;
		}
		if (!this.#respostas.pasta) {
			this.#dizer("O Golem joga em um Minecraft só dele, separado do seu, com a conta dele. No launcher, crie uma instalação nova",
				`(Minecraft ${MINECRAFT} com Fabric ${LOADER}) e, em "Diretório do jogo", escolha uma pasta só para ela. Diga aqui qual é essa pasta.`);
		}
		for (;;) {
			const p = await this.#perguntar("Pasta do jogo do Golem", this.#respostas.pasta ?? join(dirname(launcher), ".minecraft-golem"), limpar);
			if (resolve(p).toLowerCase() === resolve(launcher).toLowerCase()) {
				this.#dizer("  Essa parece ser a pasta do SEU jogo: os mods do Golem entrariam nele também.");
				if (!(await this.#sim("  Quer usar essa pasta mesmo assim?"))) continue;
			}
			this.#lembrar({ pasta: p });
			return p;
		}
	}

	#loader(pasta: string): void {
		const versoes = acharLoader(pasta, this.#o.launcher);
		const serve = versoes.find((v) => versaoServe(v, LOADER));
		if (serve) return this.#ok(`Fabric Loader ${serve} para o Minecraft ${MINECRAFT}`);
		const qual = `Fabric Loader ${LOADER} para o Minecraft ${MINECRAFT}`;
		this.#pendente(versoes.length > 0 ? `O Fabric Loader instalado é o ${versoes.join(", ")}. Instale o ${qual}, de https://fabricmc.net/use/installer/`
			: `Não achei o ${qual}. No launcher oficial, instale por https://fabricmc.net/use/installer/ ; em outro launcher, escolha essas versões ao criar a instância (se já fez isso, pode ignorar)`);
	}

	async #ondeJogam(): Promise<void> {
		this.#titulo("Onde vocês vão jogar");
		if (this.#respostas.servidorDaqui === undefined) {
			this.#dizer("O projeto traz um servidor pronto, que roda neste computador, já com as proteções do Golem.");
			this.#lembrar({ servidorDaqui: await this.#sim("Vocês vão jogar nesse servidor? (não = vocês já têm outro)") });
		} else this.#ok(`No ${this.#respostas.servidorDaqui ? "servidor deste projeto" : "outro servidor de vocês"} (para mudar, apague data/instalacao.json)`);
		if (!this.#respostas.servidorDaqui || !this.#precisaDoJava()) return;
		const padrao = this.#o.javaPadrao;
		if (padrao !== undefined && acharJava([padrao])[0]?.versao === JAVA) return;
		const { casa } = this.#java!;
		this.#pendente(`O Java ${JAVA} está instalado, mas o servidor ainda não sabe onde. ${process.platform === "win32" ? `Rode uma vez, em um terminal: setx JAVA_HOME "${casa}"` : `Ponha no seu perfil do terminal: export JAVA_HOME="${casa}"`} e abra um terminal novo`);
	}

	/** Lugares em que uma peça pode já estar baixada ou compilada. */
	#acharPeca(p: Peca): { arquivo: string; dados: Buffer } | undefined {
		const { raiz } = this.#o;
		const lugares = p.url ? [join(raiz, "data", "baixados"), servidorEm(raiz, "mods")] : [join(raiz, "mods", "cliente-dev", "build", "libs")];
		for (const lugar of lugares) {
			for (const f of existsSync(lugar) ? readdirSync(lugar).filter((n) => n.endsWith(".jar")).sort() : []) {
				if (!p.url && f !== p.arquivo) continue;
				const dados = readFileSync(join(lugar, f));
				const mod = lerMod(dados);
				if (mod?.id === p.id && mod.versao === p.versao && (!p.sha512 || hash(dados) === p.sha512)) return { arquivo: join(lugar, f), dados };
			}
		}
		return undefined;
	}

	async #baixar(p: Peca): Promise<void> {
		this.#dizer(`  Baixando ${p.nome}...`);
		try {
			const dados = await this.#o.baixar(p.url!);
			const certo = p.sha512 ? hash(dados) === p.sha512 : hash(dados, "sha256") === (await this.#o.baixar(p.sha256Url!)).toString("utf8").trim().slice(0, 64).toLowerCase();
			if (!certo) throw new Error("o arquivo chegou diferente do que a fonte publica, então joguei fora");
			gravar(join(this.#o.raiz, "data", "baixados", p.arquivo), dados);
			this.#ok(`${p.nome} ${p.versao} baixado e conferido`);
		} catch (e) {
			this.#dizer(`  Não consegui baixar ${p.nome}: ${(e as Error).message}`);
		}
	}

	/** Baixa e compila o que falta, sempre com um sim antes. */
	async #conseguirPecas(precisa: readonly Peca[]): Promise<void> {
		const { raiz } = this.#o;
		const baixaveis = precisa.filter((p) => p.url && !this.#acharPeca(p));
		if (baixaveis.length > 0) {
			this.#dizer("  Preciso baixar, das páginas oficiais:", ...baixaveis.map((p) => `    ${p.nome} ${p.versao}: ${p.url}`));
			if (await this.#sim("  Posso baixar agora?")) for (const p of baixaveis) await this.#baixar(p);
		}
		for (const p of baixaveis) {
			if (!this.#acharPeca(p)) this.#pendente(`${p.nome} ${p.versao}: rode este assistente de novo para baixar, ou baixe de ${p.pagina} e ponha o arquivo em ${join(raiz, "data", "baixados")}`);
		}
		const libs = join(raiz, "mods", "golem-guard", "build", "libs");
		const semGuard = this.#respostas.servidorDaqui !== false && !(existsSync(libs) && readdirSync(libs).some((f) => /^golem-guard-[\d.]+\.jar$/.test(f)));
		const compilar = [...(precisa.includes(CLIENTE) && !this.#acharPeca(CLIENTE) ? [CLIENTE.nome] : []), ...(semGuard ? ["golem-guard"] : [])];
		if (compilar.length === 0) return;
		const nomes = compilar.join(" e ");
		if (!this.#precisaDoJava()) return this.#pendente(`Compilar ${nomes}: precisa do Java ${JAVA}`);
		this.#dizer(`  Falta compilar ${nomes}, os mods deste projeto. Na primeira vez, isso baixa o Gradle e o Minecraft das páginas oficiais e leva alguns minutos.`);
		if (await this.#sim("  Posso compilar agora?")) {
			try {
				await this.#o.compilar(this.#java!.casa);
				this.#ok(`${nomes}: pronto`);
				return;
			} catch (e) {
				this.#dizer(`  Não deu certo: ${(e as Error).message}`);
			}
		}
		this.#pendente(`Compilar ${nomes}: rode este assistente de novo`);
	}

	async #mods(pasta: string): Promise<void> {
		this.#titulo("Os mods do jogo do Golem");
		const mods = join(pasta, "mods");
		const instalados = (existsSync(mods) ? readdirSync(mods).filter((f) => f.toLowerCase().endsWith(".jar")).sort() : []).map((arquivo) => {
			const dados = readFileSync(join(mods, arquivo));
			return { arquivo, mod: lerMod(dados), hash: hash(dados) };
		});
		const doMod = (p: Peca) => instalados.filter((i) => i.mod?.id === p.id);
		/** Sem um hash para comparar, a versão basta. */
		const igual = (p: Peca, i: (typeof instalados)[number]) => {
			const daqui = p.sha512 ? undefined : this.#acharPeca(p);
			return i.mod?.versao === p.versao && i.hash === (p.sha512 ?? (daqui ? hash(daqui.dados) : i.hash));
		};
		const pecas = [FABRIC, MCPFABRIC, CLIENTE];
		await this.#conseguirPecas(pecas.filter((p) => !doMod(p).some((i) => igual(p, i))));

		const novos: { peca: Peca; dados: Buffer }[] = [];
		const trocas: { peca: Peca; dados: Buffer | undefined; saem: string[]; motivo: string }[] = [];
		for (const peca of pecas) {
			const atuais = doMod(peca);
			const certo = atuais.find((i) => igual(peca, i));
			const ocupado = instalados.find((i) => i.arquivo === peca.arquivo && i.mod?.id !== peca.id);
			if (certo && atuais.length === 1) {
				this.#ok(`${peca.nome} ${peca.versao}`);
				continue;
			}
			const achada = certo ? undefined : this.#acharPeca(peca);
			if (!certo && !achada) continue;
			const saem = [...atuais.filter((i) => i !== certo), ...(ocupado ? [ocupado] : [])];
			if (saem.length === 0) novos.push({ peca, dados: achada!.dados });
			else {
				trocas.push({
					peca, dados: achada?.dados, saem: saem.map((i) => i.arquivo),
					motivo: certo ? "está repetido na pasta" : ocupado ? "tem o mesmo nome, mas é outro arquivo" : atuais.some((i) => i.mod?.versao === peca.versao) ? "tem a mesma versão, mas o conteúdo é outro" : `é a versão ${atuais.map((i) => i.mod!.versao).join(" e ")}`,
				});
			}
		}

		if (novos.length > 0) {
			this.#dizer("", `  Vou copiar para ${mods}${existsSync(mods) ? "" : " (a pasta ainda não existe e será criada)"}:`, ...novos.map((n) => `    + ${n.peca.arquivo}   (${n.peca.nome})`));
			if (await this.#sim("  Posso copiar?")) {
				for (const { peca, dados } of novos) if (this.#mexer(`Copiar ${peca.nome}`, () => gravar(join(mods, peca.arquivo), dados))) this.#ok(`${peca.nome} copiado`);
			} else this.#pendente(`Copiar para a pasta do jogo: ${novos.map((n) => n.peca.nome).join(", ")}`);
		}
		const antigos = join(pasta, "mods-antigos");
		for (const { peca, dados, saem, motivo } of trocas) {
			this.#dizer("", `  ${peca.nome}: já existe ${saem.join(" e ")}, que ${motivo}.`, ...(dados ? [`  O Golem foi testado com ${peca.arquivo}.`] : []), `  O antigo não é apagado: vai para ${antigos}`);
			if (!(await this.#sim(dados ? "  Posso trocar?" : "  Posso tirar o repetido?"))) {
				this.#pendente(`${peca.nome}: ficou o que já estava (${saem.join(", ")}). O testado é o ${peca.versao}`);
				continue;
			}
			const trocou = this.#mexer(`Trocar ${peca.nome}`, () => {
				for (const f of saem) this.#guardarAntigo(join(mods, f), antigos);
				if (dados) gravar(join(mods, peca.arquivo), dados);
			});
			if (trocou) this.#ok(`${peca.nome} ${peca.versao}`);
		}
	}

	async #configuracaoDaPonte(pasta: string): Promise<void> {
		const arquivo = join(pasta, "config", "mcpfabric.config.json");
		const { valor } = lerJson(arquivo);
		const atual = eObjeto(valor) ? valor : {};
		const portaServe = Number.isInteger(atual.port) && atual.port !== PORTA_DO_DONO;
		const campos: Objeto = { port: portaServe ? atual.port : PORTA, instanceName: atual.instanceName || "golem", writeDiscoveryFile: false, enableWorldWrite: false };
		// Poderes que o Golem não deve ter: só aparecem se alguém ligou.
		for (const c of ["enableUiControl", "enableMenuUiControl", "enableSupervisedControl", "enableDevTools"]) if (atual[c] === true) campos[c] = false;
		// E os que ele precisa: só aparecem se alguém desligou.
		for (const c of ["enableCommands", "enablePlayerControl", "enableVision"]) if (atual[c] === false) campos[c] = true;
		if (!(await this.#juntar(arquivo, "A configuração do MCPFabric", campos, true))) this.#pendente("A configuração do MCPFabric no jogo do Golem");
	}

	async #nomes(): Promise<void> {
		this.#titulo("Quem é quem");
		const { valor } = lerJson(join(this.#o.raiz, "data", "golem.json"));
		const feito = eObjeto(valor) ? valor : {};
		const donosFeitos = Array.isArray(feito.donos) ? feito.donos.filter(eObjeto).map((d) => String(d.nome)) : [];
		const certo = (n: string) => NOME.test(n);
		const golem = await this.#perguntar("Nome da conta do Golem no Minecraft", this.#respostas.golem ?? (typeof feito.golem === "string" ? feito.golem : undefined),
			(r) => (certo(r) ? r : { erro: "É o nome que aparece no jogo: letras, números e _, até 16." }));
		const donos = await this.#perguntar("Seu nome no Minecraft (se houver mais donos, separe por vírgulas; o primeiro é o principal)",
			this.#respostas.donos?.join(", ") ?? (donosFeitos.join(", ") || undefined), (r) => {
				const nomes = [...new Set(r.split(",").map((n) => n.trim()).filter(Boolean))];
				if (nomes.length === 0 || !nomes.every(certo)) return { erro: "Escreva os nomes que aparecem no jogo, separados por vírgula." };
				return nomes.some((n) => n.toLowerCase() === golem.toLowerCase()) ? { erro: "O Golem precisa de uma conta só dele: ela não pode ser também a de um dono." } : nomes.join(",");
			});
		this.#lembrar({ golem, donos: donos.split(",") });
	}

	async #servidor(pasta: string): Promise<void> {
		this.#titulo("O servidor");
		const { raiz } = this.#o;
		const golem = this.#respostas.golem!;
		const donos = this.#respostas.donos!;
		const { valor } = lerJson(join(raiz, "data", "golem.json"));
		const feito = eObjeto(valor) ? valor : {};
		const contas = contasDoServidor(raiz);
		for (const d of Array.isArray(feito.donos) ? feito.donos.filter(eObjeto) : []) {
			const uuid = lerUuid(d.uuid);
			if (uuid && !contas.has(String(d.nome).toLowerCase())) contas.set(String(d.nome).toLowerCase(), { nome: String(d.nome), uuid });
		}
		const config: Objeto = { ponte: join(pasta, "config", "mcpfabric.config.json"), golem };

		if (this.#respostas.servidorDaqui) {
			await this.#eula();
			const semConta = [golem, ...donos].filter((n) => !contas.has(n.toLowerCase()));
			if (semConta.length > 0) {
				this.#pendente(`O servidor ainda não conhece ${semConta.join(" e ")}. Ligue-o com "npm run servidor", digite nele ${semConta.map((n) => `"whitelist add ${n}"`).join(" e ")} e rode este assistente de novo`);
				return;
			}
			const lista = (v: unknown) => (Array.isArray(v) ? v.map((u) => lerUuid(u) ?? String(u)) : []);
			const arquivo = servidorEm(raiz, "config", "golem-guard.json");
			const { valor: guard } = lerJson(arquivo);
			const antes = eObjeto(guard) ? guard : {};
			const uuidDo = (n: string) => contas.get(n.toLowerCase())!.uuid;
			const certo = await this.#juntar(arquivo, "A proteção do servidor (golem-guard)", {
				// O guard não abre com a mesma conta dos dois lados.
				golems: [...new Set([...lista(antes.golems), uuidDo(golem)])].filter((u) => !donos.some((d) => uuidDo(d) === u)),
				owners: [...new Set([...lista(antes.owners), ...donos.map(uuidDo)])].filter((u) => u !== uuidDo(golem)),
				killCooldownSeconds: antes.killCooldownSeconds ?? 30, tpCooldownSeconds: antes.tpCooldownSeconds ?? 10,
			});
			if (!certo) this.#pendente("Dizer ao servidor quem é o Golem (golem-guard.json). Sem isso, ele é tratado como um jogador comum");
			else if (JSON.stringify(antes) !== JSON.stringify(lerJson(arquivo).valor)) this.#dizer('  Se o servidor estiver ligado, desligue (Ctrl+C) e ligue de novo para isso valer.');
			config.golem = contas.get(golem.toLowerCase())!.nome;
			config.guard = true;
		} else {
			for (const nome of donos.filter((n) => !contas.has(n.toLowerCase()))) {
				const uuid = await this.#perguntar(`UUID da conta ${nome}, que está no whitelist.json do servidor (Enter = deixar para depois)`, undefined,
					(r) => (r === "" ? "" : lerUuid(r) ?? { erro: "Um UUID tem 32 letras e números, como 11111111-1111-1111-1111-111111111111." }));
				if (!uuid) return this.#pendente(`O UUID de ${nome}: peça a quem cuida do servidor (arquivo whitelist.json) e rode este assistente de novo`);
				contas.set(nome.toLowerCase(), { nome, uuid });
			}
			if (feito.guard === undefined) {
				if (await this.#sim("Esse servidor tem o mod golem-guard deste projeto? (na dúvida, não)")) config.guard = true;
			}
			const jar = join(this.#o.launcher, "versions", MINECRAFT, `${MINECRAFT}.jar`);
			if (typeof feito.jogo !== "string" && !existsSync(servidorEm(raiz, ...JAR_DO_SERVIDOR))) {
				if (existsSync(jar)) config.jogo = jar;
				else return this.#pendente(`O arquivo do Minecraft ${MINECRAFT}, de onde o Golem lê as receitas: abra essa versão uma vez no launcher e rode este assistente de novo`);
			}
		}
		const donosFeitos = Array.isArray(feito.donos) ? feito.donos.filter(eObjeto) : [];
		config.donos = donos.map((n) => contas.get(n.toLowerCase())!).map((c) => donosFeitos.find((d) => d.nome === c.nome && d.uuid === c.uuid) ?? c);
		if (feito.ia === undefined) {
			const ia = await this.#ia();
			if (ia) config.ia = ia;
		}
		if (!(await this.#juntar(join(raiz, "data", "golem.json"), "A configuração do Golem", config))) this.#pendente("A configuração do Golem (data/golem.json)");
	}

	async #eula(): Promise<void> {
		const arquivo = servidorEm(this.#o.raiz, "eula.txt");
		if (existsSync(arquivo) && /^eula=true\s*$/m.test(readFileSync(arquivo, "utf8"))) return this.#ok("Contrato do Minecraft (EULA) aceito");
		this.#dizer("  Para ter um servidor, a Mojang exige que você aceite o contrato dela. Leia em https://aka.ms/MinecraftEULA");
		if (await this.#sim("  Você leu e aceita o contrato (EULA) do Minecraft?")) {
			gravar(arquivo, "eula=true\n");
			this.#ok("Registrado em run/servidor/eula.txt");
		} else this.#pendente("Aceitar o contrato do Minecraft (EULA). Sem isso o servidor não liga");
	}

	async #ia(): Promise<Objeto | undefined> {
		if (this.#respostas.semIA && !this.#o.ia) {
			this.#ok("IA desligada. Para ligar: npm run instalar -- --ia");
			return undefined;
		}
		this.#titulo("A IA (opcional)");
		this.#dizer("Sem ela, o Golem já entende as frases comuns e não gasta nada. Com ela, entende frases livres, desenha casas e revê os planos.",
			`Ela é paga por uso. O limite começa em US$ ${TETOS.hora} por hora e US$ ${TETOS.dia} por dia, e você pode mudar depois.`);
		if (!(await this.#sim("Quer ligar a IA?"))) {
			this.#lembrar({ semIA: true });
			return undefined;
		}
		const acesso = await this.#o.acessoIA();
		if (acesso.ok) {
			this.#ok("A conta responde. Não dá para ver daqui se ela tem crédito");
			return { tetos: TETOS };
		}
		this.#dizer(`  Ainda não dá: ${acesso.detalhe}. Sigo sem a IA; tudo o mais funciona.`, "", ...COMO_LIGAR_IA.map((l) => `  ${l}`), "  3. Rode de novo: npm run instalar -- --ia");
		this.#lembrar({ semIA: true });
		return undefined;
	}

	#fim(): void {
		this.#titulo("Resultado");
		if (this.#falta.length > 0) {
			this.#dizer("Ainda falta:", ...this.#falta.map((f, i) => `  ${i + 1}. ${f}.`), "", "Depois, rode de novo: npm run instalar");
			return;
		}
		this.#dizer("Está tudo no lugar. Para jogar:",
			...[
				...(this.#respostas.servidorDaqui ? ["Ligue o servidor: npm run servidor"] : []),
				`Abra o jogo do Golem no launcher e entre no servidor com a conta ${this.#respostas.golem}.`,
				"Confira: npm run conferir",
				"Ligue o Golem: npm start (ou dois cliques em Golem.cmd, no Windows).",
			].map((l, i) => `  ${i + 1}. ${l}`));
	}
}
