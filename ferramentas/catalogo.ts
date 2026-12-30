/**
 * Arruma a pasta `construcoes`: uma pasta por tipo e, dentro, uma por construção, com as fotos e uma ficha.
 * As fotos vêm da galeria (`npm run galeria`, e outra vez com `-- --malucas` e com `-- --fazendas`); aqui elas só diminuem para caber no repositório.
 * As que a pessoa pede no Golem.exe ficam em `construcoes/minhas`, e aqui ninguém mexe nelas.
 *
 *   npm run catalogo
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CATALOGO, GRUPOS, materiais, type Projeto, VISTAS_DA_FOTO } from "@golem/construcao";
import { nomeEmPortugues } from "../apps/golem/src/nomes.ts";

const RAIZ = join(import.meta.dirname, ".."), GALERIA = join(RAIZ, "run", "teste", "galeria"), DESTINO = join(RAIZ, "construcoes");
const VISTAS = Object.entries(VISTAS_DA_FOTO);

function osMateriais(p: Projeto): string {
	const lista = [...materiais(p.blocos)].filter(([i]) => i !== "air").sort((a, b) => b[1] - a[1]);
	return lista.slice(0, 8).map(([i, n]) => `${n} ${nomeEmPortugues(i, n)}`).join(", ") + (lista.length > 8 ? ` e mais ${lista.length - 8} tipos` : "");
}

const paraDiminuir: { de: string; para: string }[] = [], semFoto: string[] = [];
const capas = new Map<string, string>();
for (const c of CATALOGO) {
	const pasta = join(DESTINO, c.grupo, c.id);
	await mkdir(pasta, { recursive: true });
	const tem = VISTAS.filter(([v]) => {
		const de = join(GALERIA, `${c.galeria}-${v}.png`), para = join(pasta, `${v}.jpg`);
		if (existsSync(de)) paraDiminuir.push({ de, para });
		return existsSync(de) || existsSync(para);
	});
	if (tem.length === 0) semFoto.push(c.nome);
	else capas.set(c.id, tem[0]![0]);
	const p = c.projeto(), { x, y, z } = p.tamanho;
	await writeFile(join(pasta, "README.md"), [
		`# ${c.nome}`, "", c.texto, "", `- **Tamanho:** ${x} × ${z} blocos, ${y} de altura`, `- **Materiais:** ${osMateriais(p)}`,
		`- **Para pedir a um Golem:** ${c.frase ? `"${c.frase}"` : "eles ainda não erguem esta"}`, "", ...tem.flatMap(([v, t]) => [`**${t}**`, "", `![${c.nome}: ${t.toLowerCase()}](${v}.jpg)`, ""]),
	].join("\n"));
}
const quadro = (g: string) => {
	const l = CATALOGO.filter((c) => c.grupo === g);
	return Array.from({ length: Math.ceil(l.length / 3) }, (_, i) => l.slice(i * 3, i * 3 + 3)).map((tres) => tres.map((c) => `[${capas.has(c.id) ? `<img src="${g}/${c.id}/${capas.get(c.id)}.jpg" width="260" alt="${c.nome}"><br>` : ""}${c.nome}](${g}/${c.id}/README.md)`).join(" | "))
		.map((linha, i) => (i === 0 ? `| ${linha} |\n|${"---|".repeat(Math.min(3, l.length))}` : `| ${linha} |`)).join("\n");
};
await writeFile(join(DESTINO, "README.md"), `# Construções

Uma pasta por tipo e, dentro, uma por construção, com as fotos e a ficha dela.

Para pedir uma nova ou mudar uma destas, abra o Golem.exe e vá em **Construções**. As que você pedir ficam em \`construcoes/minhas\`, só no seu computador.

A madeira muda conforme as árvores do lugar; aqui é carvalho, abeto e carvalho-escuro. Estas páginas são feitas por \`npm run catalogo\`.

${Object.entries(GRUPOS).map(([g, titulo]) => `## ${titulo}\n\n${quadro(g)}`).join("\n\n")}
`);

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
console.log(`${CATALOGO.length} construções, ${paraDiminuir.length} fotos em construcoes${semFoto.length > 0 ? `; sem foto: ${semFoto.join(", ")}` : ""}`);
