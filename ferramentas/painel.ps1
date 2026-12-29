# Painel de câmeras: uma janela só, com a imagem ao vivo de cada jogo de teste e o que o Golem está fazendo.
# A grade se refaz quando um jogo abre ou fecha. É só um espelho: clicar aqui não mexe nos jogos.
#
#   npm run painel
#
# Enquanto o painel está aberto, os jogos ficam atrás dele e fora da barra de tarefas. Ao fechar, voltam ao lugar.
param([int]$Segundos = 0, [switch]$Inteiro)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Espelho {
	[StructLayout(LayoutKind.Sequential)] public struct Area { public int E, T, D, B; }
	[StructLayout(LayoutKind.Sequential)] public struct Opcoes {
		public int Quais; public Area Destino; public Area Origem; public byte Opacidade; public bool Visivel; public bool SoConteudo;
	}
	[DllImport("dwmapi.dll")] static extern int DwmRegisterThumbnail(IntPtr destino, IntPtr origem, out IntPtr espelho);
	[DllImport("dwmapi.dll")] static extern int DwmUnregisterThumbnail(IntPtr espelho);
	[DllImport("dwmapi.dll")] static extern int DwmUpdateThumbnailProperties(IntPtr espelho, ref Opcoes o);
	[DllImport("dwmapi.dll")] static extern int DwmQueryThumbnailSourceSize(IntPtr espelho, out Tamanho t);
	[StructLayout(LayoutKind.Sequential)] public struct Tamanho { public int L, A; }
	[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
	[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr j);
	[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr j, int modo);

	[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr j, out Area a);
	[DllImport("user32.dll")] static extern bool IsWindow(IntPtr j);
	[DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr j, IntPtr depois, int x, int y, int l, int a, uint opcoes);
	[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SetCurrentProcessExplicitAppUserModelID(string id);
	[DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr j, int qual, ref int valor, int tamanho);

	[ComImport, Guid("56FDF342-FD6D-11d0-958A-006097C9A090"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
	interface ITaskbarList { void HrInit(); void AddTab(IntPtr j); void DeleteTab(IntPtr j); void ActivateTab(IntPtr j); void SetActiveAlt(IntPtr j); }
	[ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090")] class TaskbarList { }
	static ITaskbarList barra;
	static ITaskbarList Barra() {
		if (barra == null) { barra = (ITaskbarList)new TaskbarList(); barra.HrInit(); }
		return barra;
	}

	const uint SEM_TAMANHO = 0x1, SEM_FOCO = 0x10, SEM_ESPERAR = 0x4000;
	/// Onde a janela está, para devolver depois.
	public static int[] Lugar(IntPtr j, int fora) {
		Area a;
		GetWindowRect(j, out a);
		// Já estava fora: um painel anterior foi encerrado à força.
		return a.E >= fora ? new int[] { 100, 100 } : new int[] { a.E, a.T };
	}
	/// Põe o jogo logo atrás do painel, sem mudar o foco. Fora da tela ou minimizado, o Windows deixa de atualizar o
	/// espelho, e a câmera congela. Só vai para fora quando o painel não o cobre: minimizado, ou menor que o jogo.
	public static void Esconder(IntPtr j, IntPtr painel, int fora) {
		Area a, p;
		GetWindowRect(j, out a);
		GetWindowRect(painel, out p);
		int l = a.D - a.E, h = a.B - a.T, x = fora, y = a.T;
		if (!IsIconic(painel) && p.D - p.E >= l && p.B - p.T >= h) { x = p.E + (p.D - p.E - l) / 2; y = p.T + (p.B - p.T - h) / 2; }
		SetWindowPos(j, painel, x, y, 0, 0, SEM_TAMANHO | SEM_FOCO | SEM_ESPERAR);
	}
	/// O Windows devolve o botão à barra quando a janela ganha foco.
	public static void SumirDaBarra(IntPtr j) { Barra().DeleteTab(j); }
	public static void Devolver(IntPtr j, int[] lugar) {
		if (!IsWindow(j)) return;
		SetWindowPos(j, new IntPtr(1), lugar[0], lugar[1], 0, 0, SEM_TAMANHO | SEM_FOCO | SEM_ESPERAR);
		Barra().AddTab(j);
	}
	public static void BarraEscura(IntPtr j) { int sim = 1; DwmSetWindowAttribute(j, 20, ref sim, 4); }

	public static IntPtr Abrir(IntPtr destino, IntPtr origem) {
		IntPtr e;
		return DwmRegisterThumbnail(destino, origem, out e) == 0 ? e : IntPtr.Zero;
	}
	public static void Fechar(IntPtr e) { DwmUnregisterThumbnail(e); }
	/// Encaixa a imagem na célula sem deformar. Devolve falso se a janela de origem sumiu.
	public static bool Encaixar(IntPtr e, int x, int y, int l, int a) {
		Tamanho t;
		if (DwmQueryThumbnailSourceSize(e, out t) != 0 || t.L == 0 || t.A == 0) return false;
		double k = Math.Min((double)l / t.L, (double)a / t.A);
		int w = (int)(t.L * k), h = (int)(t.A * k);
		var o = new Opcoes { Quais = 1 | 4 | 8 | 16, Opacidade = 255, Visivel = true, SoConteudo = true };
		o.Destino = new Area { E = x + (l - w) / 2, T = y + (a - h) / 2, D = x + (l + w) / 2, B = y + (a + h) / 2 };
		return DwmUpdateThumbnailProperties(e, ref o) == 0;
	}
}
'@
[void][Espelho]::SetProcessDPIAware()
# Sem isto a barra de tarefas trataria o painel como uma janela do PowerShell.
[void][Espelho]::SetCurrentProcessExplicitAppUserModelID('Golem.Painel')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$DIARIOS = Join-Path $PSScriptRoot '..\run\teste\diarios'
$LEGENDA = 52
$LETRA_TITULO = New-Object Drawing.Font 'Consolas', 10, ([Drawing.FontStyle]::Bold)
$LETRA = New-Object Drawing.Font 'Consolas', 9
$VERDE = [Drawing.Color]::FromArgb(128, 255, 32)

function Get-Jogos {
	Get-CimInstance Win32_Process -Filter "name='java.exe' or name='javaw.exe'" | ForEach-Object {
		if ($_.CommandLine -match 'argFiles\\runCliente(Mundo\d+|Golem|Dono)\b') {
			$nome = $Matches[1]
			$janela = (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowHandle
			if ($janela -and $janela -ne [IntPtr]::Zero) { [pscustomobject]@{ Nome = $nome; Janela = $janela } }
		}
	} | Sort-Object Nome
}

# O fim do diário, mesmo com a prova escrevendo nele.
function Read-Fim([string]$arquivo) {
	try {
		$f = [IO.File]::Open($arquivo, 'Open', 'Read', 'ReadWrite,Delete')
		try {
			[void]$f.Seek(-[math]::Min(600, $f.Length), 'End')
			$t = (New-Object IO.StreamReader($f, [Text.Encoding]::UTF8)).ReadToEnd()
		} finally { $f.Dispose() }
		return ($t.TrimEnd() -split "`n")[-1].Trim()
	} catch { return '' }
}

function Get-Legenda([string]$nome) {
	if ($nome -notmatch '^Mundo(\d+)$') { return $nome }
	$ficha = Join-Path $DIARIOS "vaga-$($Matches[1]).json"
	if (-not (Test-Path $ficha)) { return $nome }
	$v = Get-Content $ficha -Raw -Encoding UTF8 | ConvertFrom-Json
	$linha = Read-Fim (Join-Path $DIARIOS $v.diario)
	if ($linha.StartsWith('{')) { $linha = if ($linha -match '"passou":true') { 'terminou: PASSOU' } else { 'terminou: não passou' } }
	return "$($v.titulo)`n$linha"
}

# O rosto de um golem, desenhado aqui mesmo: um caractere por pixel.
$ROSTO = @(
	'..aaaaabbbbbbb..', '.aaaaabbbbbbbbc.', 'aaaabbbbbbvbbbcc', 'aaabbbbbbbvVbbcc',
	'aabbbbbbbbbvbbcc', 'aeeeeeeeeeeeeeec', 'beeeeeeeeeeeeeec', 'bbWrrbnnnnbrrWcc',
	'bbWrrbnnnNbrrWcc', 'bbbbbbnnnNbbbbcc', 'vbbbbbnnnNbbbccc', 'Vvbbbbnnnnbbbccd',
	'bVbbbbNNNNbbcccd', 'bbbbddddddddcccd', '.bbbbbccccccccd.', '..bbccccccccdd..'
)
$CORES = New-Object 'Collections.Generic.Dictionary[char,string]'
foreach ($p in 'a#DDD5CA', 'b#C3B9AD', 'c#A1978C', 'd#7A7168', 'e#6A5F56', 'r#C2282D', 'W#F2EEE8', 'n#C99F84', 'N#A57B64', 'v#4C7A2E', 'V#74A845') { $CORES[$p[0]] = $p.Substring(1) }

function New-Icone {
	$g = New-Object Drawing.Bitmap 64, 64
	$d = [Drawing.Graphics]::FromImage($g)
	for ($y = 0; $y -lt 16; $y++) {
		for ($x = 0; $x -lt 16; $x++) {
			if ($ROSTO[$y][$x] -eq '.') { continue }
			$b = New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml($CORES[$ROSTO[$y][$x]]))
			$d.FillRectangle($b, $x * 4, $y * 4, 4, 4)
			$b.Dispose()
		}
	}
	$d.Dispose()
	return [Drawing.Icon]::FromHandle($g.GetHicon())
}

$painel = New-Object System.Windows.Forms.Form
$painel.Icon = New-Icone
[Espelho]::BarraEscura($painel.Handle)
$painel.Text = 'Golem'
$painel.BackColor = [Drawing.Color]::FromArgb(18, 18, 20)
$painel.StartPosition = 'CenterScreen'
$tela = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$painel.Size = New-Object Drawing.Size ([int]($tela.Width * 0.8)), ([int]($tela.Height * 0.8))
if ($Inteiro) { $painel.WindowState = 'Maximized' }
$vazio = New-Object System.Windows.Forms.Label
$vazio.Text = 'Nenhum jogo de teste aberto. Esperando...'
$vazio.ForeColor = [Drawing.Color]::Gray
$vazio.Dock = 'Fill'
$vazio.TextAlign = 'MiddleCenter'
$painel.Controls.Add($vazio)

$script:cameras = @()
$script:erros = 0
$FORA = [System.Windows.Forms.SystemInformation]::VirtualScreen.Right + 100

function Hide-Jogos { foreach ($c in $script:cameras) { [Espelho]::Esconder($c.Janela, $painel.Handle, $FORA) } }

function Update-Grade {
	$n = $script:cameras.Count
	$vazio.Visible = $n -eq 0
	if ($n -eq 0 -or $painel.WindowState -eq 'Minimized') { return }
	$area = $painel.ClientSize
	$colunas = [int][math]::Ceiling([math]::Sqrt($n))
	$linhas = [int][math]::Ceiling($n / $colunas)
	$l = [int][math]::Floor($area.Width / $colunas)
	$a = [int][math]::Floor($area.Height / $linhas)
	for ($i = 0; $i -lt $n; $i++) {
		$c = $script:cameras[$i]
		$linha = [int][math]::Floor($i / $colunas)
		# A última linha incompleta fica centralizada.
		$nela = if ($linha -eq $linhas - 1) { $n - $colunas * $linha } else { $colunas }
		$x = [int](($area.Width - $l * $nela) / 2) + $l * ($i % $colunas)
		$y = $a * $linha
		$c.Titulo.SetBounds($x + 6, $y + $a - $LEGENDA, $l - 12, 24)
		$c.Rotulo.SetBounds($x + 6, $y + $a - $LEGENDA + 24, $l - 12, $LEGENDA - 24)
		if (-not [Espelho]::Encaixar($c.Espelho, $x + 2, $y + 2, $l - 4, $a - $LEGENDA - 4)) { $script:erros++ }
	}
}

function New-Rotulo($letra, $cor) {
	$r = New-Object System.Windows.Forms.Label
	$r.Font = $letra
	$r.ForeColor = $cor
	$r.AutoEllipsis = $true
	$r.UseMnemonic = $false
	$painel.Controls.Add($r)
	return $r
}

function Update-Cameras {
	$jogos = @(Get-Jogos)
	$agora = ($jogos | ForEach-Object { "$($_.Janela)" }) -join ','
	if ($agora -ne $script:antes) {
		$script:antes = $agora
		$antigas = $script:cameras
		foreach ($c in $antigas) {
			[Espelho]::Fechar($c.Espelho)
			foreach ($r in $c.Titulo, $c.Rotulo) { $painel.Controls.Remove($r); $r.Dispose() }
		}
		$script:cameras = @(foreach ($j in $jogos) {
			$velha = $antigas | Where-Object { $_.Janela -eq $j.Janela }
			if ([Espelho]::IsIconic($j.Janela)) { [void][Espelho]::ShowWindow($j.Janela, 4) }
			$e = [Espelho]::Abrir($painel.Handle, $j.Janela)
			if ($e -eq [IntPtr]::Zero) { continue }
			$lugar = if ($velha) { $velha.Lugar } else { [Espelho]::Lugar($j.Janela, $FORA) }
			[pscustomobject]@{ Nome = $j.Nome; Janela = $j.Janela; Lugar = $lugar; Espelho = $e; Titulo = New-Rotulo $LETRA_TITULO $VERDE; Rotulo = New-Rotulo $LETRA ([Drawing.Color]::Gainsboro) }
		})
	}
	Hide-Jogos
	foreach ($c in $script:cameras) {
		[Espelho]::SumirDaBarra($c.Janela)
		$titulo, $linha = (Get-Legenda $c.Nome) -split "`n", 2
		if ($c.Titulo.Text -ne $titulo) { $c.Titulo.Text = $titulo }
		if ($c.Rotulo.Text -ne $linha) { $c.Rotulo.Text = $linha }
	}
	Update-Grade
}

$relogio = New-Object System.Windows.Forms.Timer
$relogio.Interval = 2000
$relogio.Add_Tick({ Update-Cameras })
$painel.Add_Shown({ Update-Cameras; $relogio.Start() })
$painel.Add_Resize({ Hide-Jogos; Update-Grade })
$painel.Add_Move({ Hide-Jogos })
if ($Segundos -gt 0) {
	# Para testar: abre, espera e conta o que mostrou.
	$fim = New-Object System.Windows.Forms.Timer
	$fim.Interval = $Segundos * 1000
	$fim.Add_Tick({
		foreach ($c in $script:cameras) { Write-Host "$($c.Nome): $($c.Titulo.Text) | $($c.Rotulo.Text)" }
		Write-Host "cameras=$($script:cameras.Count) erros=$($script:erros) tamanho=$($painel.ClientSize)"
		$painel.Close()
	})
	$fim.Start()
}
try { [void]$painel.ShowDialog() }
finally {
	foreach ($c in $script:cameras) {
		[Espelho]::Fechar($c.Espelho)
		[Espelho]::Devolver($c.Janela, $c.Lugar)
	}
}
