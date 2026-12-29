/**
 * Põe o Golem.exe na área de trabalho: um abridor pequeno, com o rosto do golem, que liga o programa sem janela preta.
 *
 *   npm run atalho                     na área de trabalho
 *   npm run atalho -- --em pasta       em outra pasta
 *   npm run atalho -- --dados pasta --casa pasta
 *                                      abre com outra configuração e outro mundo, em vez de data/ e run/casa/
 *
 * Usa o compilador que já vem no Windows. O .exe guarda o endereço desta pasta: se ela mudar de lugar, rode de novo.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { paraPng } from "@golem/construcao";
import { RAIZ } from "./servidor.ts";

const MARCA = "Abre o programa do Golem";

/** O rosto do painel de câmeras, em 16 por 16. O ponto é transparente. */
const CORES: Record<string, readonly [number, number, number]> = {
	a: [0xdd, 0xd5, 0xca], b: [0xc3, 0xb9, 0xad], c: [0xa1, 0x97, 0x8c], d: [0x7a, 0x71, 0x68], e: [0x6a, 0x5f, 0x56],
	r: [0xc2, 0x28, 0x2d], W: [0xf2, 0xee, 0xe8], n: [0xc9, 0x9f, 0x84], N: [0xa5, 0x7b, 0x64], v: [0x4c, 0x7a, 0x2e], V: [0x74, 0xa8, 0x45],
};
const ROSTO = [
	"..aaaaabbbbbbb..", ".aaaaabbbbbbbbc.", "aaaabbbbbbvbbbcc", "aaabbbbbbbvVbbcc",
	"aabbbbbbbbbvbbcc", "aeeeeeeeeeeeeeec", "beeeeeeeeeeeeeec", "bbWrrbnnnnbrrWcc",
	"bbWrrbnnnNbrrWcc", "bbbbbbnnnNbbbbcc", "vbbbbbnnnNbbbccc", "Vvbbbbnnnnbbbccd",
	"bVbbbbNNNNbbcccd", "bbbbddddddddcccd", ".bbbbbccccccccd.", "..bbccccccccdd..",
];

export function rosto(lado: number): { largura: number; altura: number; pixels: Uint8Array } {
	const pixels = new Uint8Array(lado * lado * 4);
	for (let y = 0; y < lado; y++) for (let x = 0; x < lado; x++) {
		const cor = CORES[ROSTO[Math.floor(y * 16 / lado)]![Math.floor(x * 16 / lado)]!];
		if (cor) pixels.set([...cor, 255], (y * lado + x) * 4);
	}
	return { largura: lado, altura: lado, pixels };
}

/** Os tamanhos pequenos vão em BMP, que todo lugar do Windows lê; o grande, em PNG, como o formato pede. */
function imagem(lado: number): Buffer {
	const i = rosto(lado);
	if (lado >= 256) return paraPng(i);
	const cabeca = Buffer.alloc(40);
	cabeca.writeUInt32LE(40, 0);
	cabeca.writeInt32LE(lado, 4);
	// A altura conta também a máscara.
	cabeca.writeInt32LE(lado * 2, 8);
	cabeca.writeUInt16LE(1, 12);
	cabeca.writeUInt16LE(32, 14);
	const cor = Buffer.alloc(lado * lado * 4);
	for (let y = 0; y < lado; y++) for (let x = 0; x < lado; x++) {
		const [r, g, b, a] = i.pixels.subarray((y * lado + x) * 4);
		cor.set([b!, g!, r!, a!], ((lado - 1 - y) * lado + x) * 4);
	}
	return Buffer.concat([cabeca, cor, Buffer.alloc(Math.ceil(lado / 32) * 4 * lado)]);
}

/** Os que o Windows pede em telas de 100% a 300%. Faltando o exato, ele encolhe um maior e o desenho sai borrado. */
const LADOS = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 120, 128, 144, 192, 256];

export function icone(lados: readonly number[] = LADOS): Buffer {
	const imagens = lados.map(imagem);
	const cabeca = Buffer.alloc(6 + 16 * lados.length);
	cabeca.writeUInt16LE(1, 2);
	cabeca.writeUInt16LE(lados.length, 4);
	let onde = cabeca.length;
	for (const [n, dados] of imagens.entries()) {
		const e = 6 + 16 * n;
		// Zero quer dizer 256.
		cabeca[e] = cabeca[e + 1] = lados[n]! % 256;
		cabeca.writeUInt16LE(1, e + 4);
		cabeca.writeUInt16LE(32, e + 6);
		cabeca.writeUInt32LE(dados.length, e + 8);
		cabeca.writeUInt32LE(onde, e + 12);
		onde += dados.length;
	}
	return Buffer.concat([cabeca, ...imagens]);
}

const literal = (t: string) => `@"${t.replaceAll('"', '""')}"`;

const codigo = (raiz: string, node: string, fixos: string[]) => `using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Golem")]
[assembly: AssemblyProduct("Golem")]
[assembly: AssemblyDescription("${MARCA}")]

static class Abridor
{
    const string Raiz = ${literal(raiz)};
    const string NodeDaqui = ${literal(node)};
    /// O que vai sempre junto, como outra pasta de dados.
    const string Fixos = ${literal(fixos.map((f) => ` "${f}"`).join(""))};

    static string AcharNode()
    {
        if (File.Exists(NodeDaqui)) return NodeDaqui;
        string lugares = Environment.GetEnvironmentVariable("PATH") + ";" + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs")
            + ";" + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\\nodejs");
        foreach (string p in lugares.Split(';'))
        {
            try { string n = Path.Combine(p.Trim(' ', '"'), "node.exe"); if (p.Trim() != "" && File.Exists(n)) return n; } catch (ArgumentException) { }
        }
        return null;
    }

    static int Falhar(string texto)
    {
        MessageBox.Show(texto, "Golem", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return 1;
    }

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        string porteiro = Path.Combine(Raiz, @"ferramentas\\porteiro.cjs");
        if (!File.Exists(porteiro)) return Falhar("Não achei a pasta do Golem:\\n" + Raiz + "\\n\\nSe ela mudou de lugar, abra um terminal na pasta nova e rode:\\nnpm run atalho");
        string node = AcharNode();
        if (node == null) return Falhar("Falta instalar o Node.js.\\n\\nBaixe em https://nodejs.org, instale e abra o Golem de novo.");
        string motivo = Path.Combine(Path.GetTempPath(), "golem-erro-" + Process.GetCurrentProcess().Id + ".txt");
        ProcessStartInfo i = new ProcessStartInfo(node, "\\"" + porteiro + "\\" apps\\\\programa\\\\src\\\\main.ts" + Fixos + (args.Length == 0 ? "" : " \\"" + string.Join("\\" \\"", args) + "\\""));
        i.WorkingDirectory = Raiz;
        i.UseShellExecute = false;
        i.CreateNoWindow = true;
        i.EnvironmentVariables["GOLEM_ERRO"] = motivo;
        using (Process p = Process.Start(i))
        {
            // Quem não consegue abrir para logo no começo. Depois disso, quem conversa com a pessoa é a janela.
            if (!p.WaitForExit(15000) || p.ExitCode == 0) return 0;
            string texto = File.Exists(motivo) ? File.ReadAllText(motivo) : "O programa do Golem fechou logo ao abrir.";
            try { File.Delete(motivo); } catch (IOException) { }
            return Falhar(texto);
        }
    }
}
`;

function compilador(): string {
	const base = join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64");
	const versao = existsSync(base) ? readdirSync(base).filter((v) => v.startsWith("v4") && existsSync(join(base, v, "csc.exe"))).at(-1) : undefined;
	if (!versao) throw new Error("não achei o compilador do .NET Framework neste Windows. Use npm run programa");
	return join(base, versao, "csc.exe");
}

export function compilar(destino: string, raiz = RAIZ, node = process.execPath, fixos: string[] = []): void {
	// Um Golem.exe que não é deste programa não pode ser trocado.
	if (existsSync(destino) && !readFileSync(destino).includes(Buffer.from(MARCA, "utf16le"))) throw new Error(`já existe outro programa em ${destino}`);
	const pasta = mkdtempSync(join(tmpdir(), "golem-atalho-"));
	try {
		const fonte = join(pasta, "Golem.cs"), ico = join(pasta, "golem.ico"), manifesto = join(pasta, "Golem.manifest");
		// O compilador antigo só entende UTF-8 com a marca no começo.
		writeFileSync(fonte, `\uFEFF${codigo(raiz, node, fixos)}`);
		writeFileSync(ico, icone());
		writeFileSync(manifesto, `<?xml version="1.0" encoding="utf-8"?>
<assembly manifestVersion="1.0" xmlns="urn:schemas-microsoft-com:asm.v1"><trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo><application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware></windowsSettings></application></assembly>`);
		execFileSync(compilador(), ["/nologo", "/target:winexe", "/optimize+", `/out:${destino}`, `/win32icon:${ico}`, `/win32manifest:${manifesto}`, "/r:System.Windows.Forms.dll", fonte], { encoding: "utf8", windowsHide: true });
	} catch (e) {
		const { stdout } = e as { stdout?: string };
		throw new Error(stdout?.trim() || (e as Error).message);
	} finally {
		rmSync(pasta, { recursive: true, force: true });
	}
}

// Pelo porteiro, `import.meta.main` não vale: ele importa este arquivo.
if (import.meta.main || process.argv[1] === import.meta.filename) {
	if (process.platform !== "win32") throw new Error("o Golem.exe é só para o Windows. Use npm run programa");
	const { values } = parseArgs({ options: { em: { type: "string" }, dados: { type: "string" }, casa: { type: "string" } } });
	const fixos = (["dados", "casa"] as const).flatMap((o) => (values[o] ? [`--${o}`, resolve(values[o])] : []));
	const pasta = values.em ? resolve(values.em) : execFileSync("powershell", ["-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')"], { encoding: "utf8", windowsHide: true }).trim();
	const destino = join(pasta, "Golem.exe");
	compilar(destino, RAIZ, process.execPath, fixos);
	// O Windows guarda o ícone antigo até alguém pedir para olhar de novo. Sem isso, só demora mais a aparecer.
	try { execFileSync(join(process.env.WINDIR ?? "C:\\Windows", "System32", "ie4uinit.exe"), ["-show"], { windowsHide: true, timeout: 10_000 }); } catch { }
	console.log(`Pronto: ${destino}\nDois cliques abrem o Golem.`);
}
