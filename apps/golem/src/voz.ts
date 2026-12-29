/** Lê as respostas em voz alta com a voz do Windows. Nada sai do computador. */
import { type ChildProcess, spawn } from "node:child_process";

/** Cada linha que chega é uma frase em base64: o texto nunca vira comando. */
const FALADOR = `
Add-Type -AssemblyName System.Speech
$voz = New-Object System.Speech.Synthesis.SpeechSynthesizer
$pt = $voz.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'pt-BR' } | Select-Object -First 1
if (-not $pt) { [Console]::Error.WriteLine('sem-voz'); exit 3 }
$voz.SelectVoice($pt.VoiceInfo.Name)
$voz.Rate = 1
while ($null -ne ($linha = [Console]::In.ReadLine())) {
  $voz.Speak([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($linha)))
}
`;

/** O que não faz sentido ouvir: coordenadas viram uma palavra, e listas longas são cortadas. */
export function paraOuvir(texto: string): string {
	const t = texto
		.replace(/\(?-?\d+ -?\d+ -?\d+\)?/g, "um lugar marcado")
		.replace(/https?:\/\/\S+/g, "um endereço")
		.replace(/\s+/g, " ").trim();
	if (t.length <= 240) return t;
	const corte = t.slice(0, 240);
	return `${corte.slice(0, Math.max(corte.lastIndexOf(". ") + 1, corte.lastIndexOf(", "), 80))} e mais, na tela.`;
}

export class Voz {
	#programa: ChildProcess | undefined;
	readonly #aviso: (motivo: string) => void;

	/** `aviso` recebe o motivo se a voz não funcionar. */
	constructor(aviso: (motivo: string) => void) {
		this.#aviso = aviso;
	}

	get ligada(): boolean {
		return this.#programa !== undefined;
	}

	ligar(): void {
		if (this.#programa) return;
		if (process.platform !== "win32") return this.#aviso("A voz usa o Windows, e este computador não é Windows.");
		const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(FALADOR, "utf16le").toString("base64")], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
		this.#programa = p;
		p.stdin!.on("error", () => undefined);
		p.on("error", () => this.#caiu(p, "Não consegui abrir a voz do Windows."));
		p.on("exit", (codigo) => this.#caiu(p, codigo === 3 ? "O Windows não tem uma voz em português. Instale em Configurações > Hora e idioma > Fala." : "A voz do Windows parou."));
	}

	falar(texto: string): void {
		const t = paraOuvir(texto);
		if (t) this.#programa?.stdin!.write(`${Buffer.from(t, "utf8").toString("base64")}\n`);
	}

	desligar(): void {
		const p = this.#programa;
		this.#programa = undefined;
		p?.kill();
	}

	#caiu(p: ChildProcess, motivo: string): void {
		if (this.#programa !== p) return;
		this.#programa = undefined;
		this.#aviso(motivo);
	}
}
