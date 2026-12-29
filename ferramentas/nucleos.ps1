# O Windows junta nos núcleos econômicos tudo o que roda sem janela na frente. Com vários mundos de teste, eles
# lotam enquanto os rápidos ficam parados. Este vigia pede, só para os processos deste projeto, que não economize.
# Não muda a configuração do computador; vale até cada processo fechar.
param([int]$Minutos = 600)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Nucleos {
	[StructLayout(LayoutKind.Sequential)] struct Economia { public uint Versao, Controle, Estado; }
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool SetProcessInformation(IntPtr h, int classe, ref Economia e, int tamanho);
	public static bool Rapido(IntPtr h) { var e = new Economia { Versao = 1, Controle = 1, Estado = 0 }; return SetProcessInformation(h, 4, ref e, 12); }
}
'@
$projeto = [regex]::Escape((Split-Path $PSScriptRoot))
$feitos = @{}
for ($fim = (Get-Date).AddMinutes($Minutos); (Get-Date) -lt $fim; Start-Sleep 3) {
	$novos = @(Get-Process java, node -ErrorAction SilentlyContinue | Where-Object { -not $feitos[$_.Id] })
	if ($novos.Count -eq 0) { continue }
	$linhas = @{}
	Get-CimInstance Win32_Process -Filter "name='java.exe' or name='node.exe'" | ForEach-Object { $linhas[[int]$_.ProcessId] = [string]$_.CommandLine }
	foreach ($p in $novos) {
		$feitos[$p.Id] = $true
		if ($linhas[$p.Id] -match "$projeto|fabric-server\.jar|GradleDaemon|ferramentas[\\/]prova-") { try { [void][Nucleos]::Rapido($p.Handle) } catch {} }
	}
}
