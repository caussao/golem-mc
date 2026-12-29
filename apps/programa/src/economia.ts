import { spawn } from "node:child_process";

const CODIGO = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Nucleos {
	[StructLayout(LayoutKind.Sequential)] struct Economia { public uint Versao, Controle, Estado; }
	[DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr h, int classe, ref Economia e, int tamanho);
	public static bool Rapido(IntPtr h) { var e = new Economia { Versao = 1, Controle = 1, Estado = 0 }; return SetProcessInformation(h, 4, ref e, 12); }
}
'@
`;

/**
 * O Windows junta nos núcleos econômicos o que roda sem janela na frente, e o mundo demorava minutos para abrir.
 * Pede, só para este processo, que não economize. Vale até ele fechar. Se não der, ele só fica mais lento.
 */
export function semEconomia(pid: number | undefined): void {
	if (process.platform !== "win32" || pid === undefined) return;
	const comando = `${CODIGO}[void][Nucleos]::Rapido((Get-Process -Id ${pid}).Handle)`;
	const p = spawn("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(comando, "utf16le").toString("base64")], { stdio: "ignore", windowsHide: true });
	p.on("error", () => undefined);
	p.unref();
}
