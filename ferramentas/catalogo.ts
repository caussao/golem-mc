/**
 * Catálogo das construções. As fotos ficam em docs/construcoes, em uma pasta por tipo e mais nada; a página com o nome,
 * o tamanho e os materiais de cada uma é docs/construcoes.md.
 * As fotos vêm da galeria (`npm run galeria`, e outra vez com `-- --malucas` e com `-- --fazendas`); aqui elas só diminuem para caber no repositório.
 *
 *   npm run catalogo
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { acabar, completar, gerar, itemDe, type Maluca, MALUCAS, maluca, type Modelo, MODELOS, plantaDoEstilo, type Projeto, projetoDaMata, projetoDaMina, projetoDoCampo, projetoDoDormitorio, TODO_LUXO } from "@golem/construcao";

const RAIZ = join(import.meta.dirname, ".."), TESTE = join(RAIZ, "run", "teste"), GALERIA = join(TESTE, "galeria"), DESTINO = join(RAIZ, "docs", "construcoes");
const NORMAIS: Readonly<Record<Modelo, readonly [nome: string, texto: string]>> = {
	lenhador: ["Cabana do lenhador", "Toras deitadas que se cruzam nos cantos, com varanda de ponta a ponta."],
	pastor: ["Cabana do pastor", "Pedra gasta embaixo, telhado a pique e telheiro de lenha encostado."],
	fazenda: ["Casa de fazenda", "Casa em L, de pedra e tábua, com alpendre no canto."],
	chale: ["Chalé", "O telhado desce até o chão: é a mais barata para o tamanho."],
	celeiro: ["Celeiro", "Telhado quebrado, portão alto com travas em X, feno e baias."],
	estalagem: ["Estalagem", "Térreo de pedra, andar de cima que avança sobre a rua, sacada e ala lateral."],
	armazem: ["Armazém", "A sala de baús da vila: um tipo de coisa por baú, com corredor no meio."],
};
const DOIDAS: Readonly<Record<Maluca, readonly [nome: string, texto: string]>> = {
	dragao: ["Dragão", "Enrolado numa torre em ruínas, de asas abertas e cuspindo fogo."],
	navio: ["Navio voador", "Navio de madeira pendurado num balão listrado, preso pela âncora."],
	cogumelo: ["Castelo no cogumelo", "Um castelo em cima do chapéu de um cogumelo gigante. Sobe-se por dentro do pé."],
	polvo: ["Polvo de cartola", "Um tentáculo ergue um barquinho, e outro segura um lampião."],
	bule: ["Casa no bule", "Dois andares dentro de um bule, que serve chá numa xícara."],
	golem: ["Golem gigante", "O golem de ferro do jogo em tamanho enorme, com porta no pé e salas no peito e na cabeça."],
	ilha: ["Ilha flutuante", "Casinha, cerejeira, cristais por baixo e uma cachoeira por onde se sobe."],
	foguete: ["Foguete", "Saindo do chão, com a torre de lançamento ao lado."],
	avesso: ["Estalagem do avesso", "Caiu do céu de telhado para baixo. Até a árvore do quintal está ao contrário."],
	arvore: ["Vila na árvore", "Casinhas redondas nos galhos, com escada em volta do tronco e pontes."],
};
const VISTAS = [["frente", "De frente"], ["fundos", "De trás"], ["dentro", "Por dentro"], ["cima", "De cima"]] as const;

/** Uma pasta para cada, com o título na página. */
const GRUPOS = { casas: "Casas", dormitorio: "Dormitório", armazem: "Armazém", fazendas: "Fazendas", malucas: "Malucas" } as const;
interface Ficha { id: string; grupo: keyof typeof GRUPOS; nome: string; texto: string; projeto: Projeto; fotos: readonly (readonly [de: string, vista: string, titulo: string])[] }
const daGaleria = (id: string) => VISTAS.map(([v, titulo]) => [join(GALERIA, `${id}-${v}.png`), v, titulo] as const);
const fichas: Ficha[] = [
	...MODELOS.map((id): Ficha => ({ id, grupo: id === "armazem" ? "armazem" : "casas", nome: NORMAIS[id][0], texto: NORMAIS[id][1], projeto: acabar(gerar(plantaDoEstilo(completar({ modelo: id }), ["oak", "spruce", "dark_oak"])), TODO_LUXO), fotos: daGaleria(id) })),
	{ id: "dormitorio", grupo: "dormitorio", nome: "Dormitório", texto: "O primeiro teto da vila: cama para todos, baús e lugar para fabricar.", projeto: projetoDoDormitorio("oak"), fotos: daGaleria("dormitorio") },
	{ id: "plantacao", grupo: "fazendas", nome: "Plantação", texto: "Trigo, cenoura, batata e beterraba em fileiras, com água no meio.", projeto: projetoDoCampo({ campo: "plantacao" }), fotos: daGaleria("plantacao") },
	{ id: "bosque", grupo: "fazendas", nome: "Bosque", texto: "Madeira perto de casa, até 56 árvores, com um lampião em cada vão. Segue o terreno, sem cerca. Começa com seis mudas e enche com as espécies que os Golems trazem.", projeto: projetoDaMata(8, 7, "oak", () => 0)!.projeto, fotos: daGaleria("bosque") },
	{ id: "cercado de ovelhas", grupo: "fazendas", nome: "Criação de ovelhas", texto: "Dá a lã das camas, sem matar nenhuma: o Golem alimenta, tosquia e leva a lã ao baú. Telheiro no fundo e luz para a noite.", projeto: projetoDoCampo({ campo: "cercado", bicho: "sheep", tamanho: "pequena" }), fotos: daGaleria("criacao-de-ovelhas") },
	{ id: "cercado de vacas", grupo: "fazendas", nome: "Criação de vacas", texto: "Dá carne e couro. Só se abate o que passa do rebanho que se mantém.", projeto: projetoDoCampo({ campo: "cercado", bicho: "cow", tamanho: "pequena" }), fotos: daGaleria("criacao-de-vacas") },
	{ id: "cercado", grupo: "fazendas", nome: "Criação de bichos", texto: "O mesmo cercado para porco ou galinha: um tipo em cada.", projeto: projetoDoCampo({ campo: "cercado" }), fotos: daGaleria("cercado") },
	{ id: "mina", grupo: "fazendas", nome: "Mina", texto: "A casa por onde se desce para a pedra e os minérios.", projeto: acabar(projetoDaMina(["oak"]), TODO_LUXO), fotos: daGaleria("mina") },
	...MALUCAS.map((id): Ficha => ({ id, grupo: "malucas", nome: DOIDAS[id][0], texto: DOIDAS[id][1], projeto: maluca(id), fotos: daGaleria(id) })),
];

function materiais(p: Projeto): string {
	const conta = new Map<string, number>();
	for (const b of p.blocos) {
		if (/half=upper|part=head/.test(b.estado)) continue;
		const { item, quantidade } = itemDe(b.estado);
		conta.set(item, (conta.get(item) ?? 0) + quantidade);
	}
	const lista = [...conta].filter(([i, n]) => n > 0 && i !== "air").sort((a, b) => b[1] - a[1]);
	return lista.slice(0, 8).map(([i, n]) => `${n} \`${i}\``).join(", ") + (lista.length > 8 ? ` e mais ${lista.length - 8} tipos` : "");
}

const paraDiminuir: { de: string; para: string }[] = [], semFoto: string[] = [];
/** O nome do arquivo é o da construção, para achar a foto sem abrir a página. */
const arquivo = (nome: string) => nome.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ /g, "-");
const paginas: Record<Ficha["grupo"], string[]> = { casas: [], dormitorio: [], armazem: [], fazendas: [], malucas: [] };
for (const f of fichas) {
	await mkdir(join(DESTINO, f.grupo), { recursive: true });
	const tem = f.fotos.filter(([de, v]) => {
		const para = join(DESTINO, f.grupo, `${arquivo(f.nome)}-${v}.jpg`);
		if (existsSync(de)) paraDiminuir.push({ de, para });
		return existsSync(de) || existsSync(para);
	});
	if (tem.length === 0) semFoto.push(f.nome);
	const { x, y, z } = f.projeto.tamanho;
	paginas[f.grupo].push([`### ${f.nome}`, "", f.texto, "", `- **Nome no código:** \`${f.id}\``, `- **Tamanho:** ${x} × ${z} blocos, ${y} de altura`, `- **Materiais:** ${materiais(f.projeto)}`, "",
		...(tem.length === 0 ? ["Ainda sem foto.", ""] : [`| ${tem.map(([, , t]) => t).join(" | ")} |`, `|${tem.map(() => "---").join("|")}|`, `| ${tem.map(([, v, t]) => `![${f.nome}: ${t.toLowerCase()}](construcoes/${f.grupo}/${arquivo(f.nome)}-${v}.jpg)`).join(" | ")} |`, ""])].join("\n"));
}
const indice = (g: Ficha["grupo"]) => fichas.filter((f) => f.grupo === g).map((f) => `- [${f.nome}](#${f.nome.toLowerCase().replace(/ /g, "-")})`).join("\n");
const grupos = Object.entries(GRUPOS) as [Ficha["grupo"], string][];
await writeFile(`${DESTINO}.md`, `# Catálogo de construções

Feito por \`npm run catalogo\` a partir dos modelos em \`packages/construcao\`. Para mudar algo aqui, mude o modelo e rode de novo.
A madeira muda conforme as árvores do lugar; aqui é carvalho, abeto e carvalho-escuro.
As malucas estão guardadas: os Golems ainda não as erguem sozinhos.

${grupos.map(([g, titulo]) => `**${titulo}** ([fotos](construcoes/${g})):\n\n${indice(g)}`).join("\n\n")}

${grupos.map(([g, titulo]) => `## ${titulo}\n\n${paginas[g].join("\n")}`).join("\n")}`);

// Sem biblioteca de imagem: quem diminui é o próprio Windows.
const LADO = 900;
execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Drawing
$cod = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$q = New-Object System.Drawing.Imaging.EncoderParameters 1
$q.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 82L
foreach ($f in ($env:FOTOS | ConvertFrom-Json)) {
	$a = [System.Drawing.Image]::FromFile($f.de)
	$l = [Math]::Min(${LADO}, $a.Width)
	$b = New-Object System.Drawing.Bitmap $l, ([int]($a.Height * $l / $a.Width))
	$g = [System.Drawing.Graphics]::FromImage($b)
	$g.InterpolationMode = 'HighQualityBicubic'
	$g.DrawImage($a, 0, 0, $b.Width, $b.Height)
	$b.Save($f.para, $cod, $q)
	$g.Dispose(); $b.Dispose(); $a.Dispose()
}`], { env: { ...process.env, FOTOS: JSON.stringify(paraDiminuir) }, stdio: "inherit" });
console.log(`${fichas.length} construções, ${paraDiminuir.length} fotos em docs/construcoes${semFoto.length > 0 ? `; sem foto: ${semFoto.join(", ")}` : ""}`);
