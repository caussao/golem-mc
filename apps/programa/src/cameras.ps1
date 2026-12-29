# Ajudante de cameras.ts: fotografa as janelas dos jogos deste projeto, mesmo atrás de outras ou fora da tela.
# Entra por stdin, uma linha por pedido: "listar 1", "foto 2 <janela> <largura>", "esconder 1|0", "icone <arquivo> <perfil>" (em base64).
# Sai por stdout: "<pedido> <tamanho>\n" e os bytes. Quando o stdin fecha, devolve as janelas ao lugar e termina.
Add-Type -ReferencedAssemblies System.Drawing, System.Management, System.Windows.Forms -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public static class Cameras {
	[StructLayout(LayoutKind.Sequential)] struct Area { public int E, T, D, B; }
	delegate bool Visita(IntPtr j, IntPtr nada);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr j, StringBuilder s, int max);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadImage(IntPtr nada, string arquivo, uint tipo, int l, int a, uint opcoes);
	[DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr j, uint m, IntPtr w, IntPtr l, uint opcoes, uint prazo, out IntPtr r);
	[DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr j);
	[DllImport("user32.dll")] static extern bool EnumWindows(Visita v, IntPtr nada);
	[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr j);
	[DllImport("user32.dll")] static extern bool IsWindow(IntPtr j);
	[DllImport("user32.dll")] static extern bool IsIconic(IntPtr j);
	[DllImport("user32.dll")] static extern bool ShowWindow(IntPtr j, int modo);
	[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr j, int qual);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr j, out int processo);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr j, StringBuilder s, int max);
	[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr j, out Area a);
	[DllImport("user32.dll")] static extern bool GetClientRect(IntPtr j, out Area a);
	[DllImport("user32.dll")] static extern bool PrintWindow(IntPtr j, IntPtr dc, uint opcoes);
	[DllImport("user32.dll")] static extern bool SetProcessDPIAware();
	[DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr j, IntPtr depois, int x, int y, int l, int a, uint opcoes);

	[ComImport, Guid("56FDF342-FD6D-11d0-958A-006097C9A090"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
	interface ITaskbarList { void HrInit(); void AddTab(IntPtr j); void DeleteTab(IntPtr j); void ActivateTab(IntPtr j); void SetActiveAlt(IntPtr j); }
	[ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090")] class TaskbarList { }

	/// Fora desta lista nada é fotografado: o Minecraft da própria pessoa nunca entra nela.
	static readonly Regex DO_PROJETO = new Regex(@"argFiles[\\/]runCliente(Mundo\d+|Golem|Dono|Casa)\b");
	const uint SEM_TAMANHO = 0x1, SEM_FOCO = 0x10, SEM_ESPERAR = 0x4000;

	class Jogo { public IntPtr Janela; public int Processo; public string Comando; public Bitmap Inteira; }
	static readonly Dictionary<int, KeyValuePair<long, string>> comandos = new Dictionary<int, KeyValuePair<long, string>>();
	static Dictionary<IntPtr, Jogo> jogos = new Dictionary<IntPtr, Jogo>();
	static readonly Dictionary<IntPtr, Point> escondidas = new Dictionary<IntPtr, Point>();
	static readonly object trava = new object(), saida = new object();
	static bool esconder;
	static string icone, perfil;
	static readonly Dictionary<int, IntPtr> icones = new Dictionary<int, IntPtr>();
	static Stream fora;
	static ImageCodecInfo jpeg;

	/// A linha de comando só é lida uma vez por processo: perguntar ao Windows é caro.
	static string Comando(Process p) {
		long comeco;
		try { comeco = p.StartTime.Ticks; } catch { return null; }
		KeyValuePair<long, string> c;
		if (comandos.TryGetValue(p.Id, out c) && c.Key == comeco) return c.Value;
		string linha = null;
		using (var b = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId=" + p.Id))
			foreach (ManagementObject o in b.Get()) linha = o["CommandLine"] as string;
		// A do jogo da pessoa pode trazer a senha da sessão: não fica guardada.
		if (linha == null || !(DO_PROJETO.IsMatch(linha) || (perfil != null && linha.IndexOf(perfil, StringComparison.OrdinalIgnoreCase) >= 0))) linha = null;
		comandos[p.Id] = new KeyValuePair<long, string>(comeco, linha);
		return linha;
	}

	static void Procurar() {
		lock (trava) {
			var nossos = new Dictionary<int, string>();
			foreach (var nome in new[] { "java", "javaw" }) foreach (var p in Process.GetProcessesByName(nome)) using (p) {
				var c = Comando(p);
				if (c != null) nossos[p.Id] = c;
			}
			var achados = new Dictionary<IntPtr, Jogo>();
			if (nossos.Count > 0) EnumWindows((j, nada) => {
				int processo;
				GetWindowThreadProcessId(j, out processo);
				string comando;
				if (!nossos.TryGetValue(processo, out comando) || !IsWindowVisible(j) || GetWindow(j, 4) != IntPtr.Zero) return true;
				var classe = new StringBuilder(64);
				GetClassName(j, classe, 64);
				if (classe.ToString() == "ConsoleWindowClass") return true;
				Jogo velho;
				achados[j] = jogos.TryGetValue(j, out velho) && velho.Processo == processo ? velho : new Jogo { Janela = j, Processo = processo, Comando = comando };
				return true;
			}, IntPtr.Zero);
			foreach (var v in jogos.Values) if (!achados.ContainsKey(v.Janela)) lock (v) { if (v.Inteira != null) v.Inteira.Dispose(); v.Inteira = null; }
			jogos = achados;
			foreach (var j in new List<IntPtr>(escondidas.Keys)) if (!achados.ContainsKey(j)) escondidas.Remove(j);
		}
	}

	static string Texto(string t) {
		var s = new StringBuilder("\"");
		foreach (var c in t) {
			if (c == '"' || c == '\\') s.Append('\\').Append(c);
			else if (c < 32 || c > 126) s.Append("\\u").Append(((int)c).ToString("x4"));
			else s.Append(c);
		}
		return s.Append('"').ToString();
	}

	static byte[] Listar() {
		Procurar();
		var linhas = new List<string>();
		lock (trava) foreach (var j in jogos.Values) linhas.Add("{\"id\":\"" + j.Janela.ToInt64() + "\",\"comando\":" + Texto(j.Comando) + "}");
		return Encoding.ASCII.GetBytes("[" + string.Join(",", linhas) + "]");
	}

	static byte[] Foto(IntPtr janela, int largura) {
		Jogo jogo;
		lock (trava) jogos.TryGetValue(janela, out jogo);
		if (jogo == null) return new byte[0];
		// O Windows reaproveita o número de uma janela fechada.
		int processo;
		GetWindowThreadProcessId(janela, out processo);
		if (processo != jogo.Processo || IsIconic(janela)) return new byte[0];
		lock (jogo) {
			Area a;
			if (!GetClientRect(janela, out a) || a.D < 1 || a.B < 1) return new byte[0];
			if (jogo.Inteira == null || jogo.Inteira.Width != a.D || jogo.Inteira.Height != a.B) {
				if (jogo.Inteira != null) jogo.Inteira.Dispose();
				jogo.Inteira = new Bitmap(a.D, a.B, PixelFormat.Format32bppRgb);
			}
			using (var g = Graphics.FromImage(jogo.Inteira)) {
				var dc = g.GetHdc();
				// 1: só o conteúdo, sem a moldura. 2: o que a placa de vídeo desenhou; sem isto o jogo sai preto.
				bool deu;
				try { deu = PrintWindow(janela, dc, 1 | 2); } finally { g.ReleaseHdc(dc); }
				if (!deu) return new byte[0];
			}
			int l = Math.Min(largura, a.D), h = Math.Max(1, (int)Math.Round((double)a.B * l / a.D));
			using (var memoria = new MemoryStream())
			using (var qualidade = new EncoderParameters(1)) {
				qualidade.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 75L);
				if (l == a.D) jogo.Inteira.Save(memoria, jpeg, qualidade);
				else using (var menor = new Bitmap(l, h, PixelFormat.Format24bppRgb)) {
					using (var g = Graphics.FromImage(menor)) {
						g.InterpolationMode = InterpolationMode.Bilinear;
						g.PixelOffsetMode = PixelOffsetMode.Half;
						g.CompositingMode = CompositingMode.SourceCopy;
						g.DrawImage(jogo.Inteira, new Rectangle(0, 0, l, h), 0, 0, a.D, a.B, GraphicsUnit.Pixel);
					}
					menor.Save(memoria, jpeg, qualidade);
				}
				return memoria.ToArray();
			}
		}
	}

	/// O Edge estica o desenho pequeno da página para a barra de tarefas. Aqui a janela ganha o do tamanho exato da tela.
	static void VestirJanela() {
		if (icone == null) return;
		EnumWindows((j, nada) => {
			var t = new StringBuilder(64);
			GetWindowText(j, t, 64);
			if (!t.ToString().StartsWith("Golem") || !IsWindowVisible(j)) return true;
			GetClassName(j, t, 64);
			if (!t.ToString().StartsWith("Chrome_WidgetWin")) return true;
			int processo;
			GetWindowThreadProcessId(j, out processo);
			if (!DaJanela(processo)) return true;
			for (int grande = 0; grande < 2; grande++) {
				int lado = (int)(GetDpiForWindow(j) * (grande == 1 ? 24 : 16) / 96);
				IntPtr novo, atual;
				if (!icones.TryGetValue(lado, out novo)) icones[lado] = novo = LoadImage(IntPtr.Zero, icone, 1, lado, lado, 0x10);
				if (novo == IntPtr.Zero) continue;
				// A página troca o ícone quando recarrega: só mexe se não for mais o nosso.
				SendMessageTimeout(j, 0x7F, new IntPtr(grande), IntPtr.Zero, 2, 500, out atual);
				if (atual != novo) SendMessageTimeout(j, 0x80, new IntPtr(grande), novo, 2, 500, out atual);
			}
			return true;
		}, IntPtr.Zero);
	}

	/// A janela do programa é a do Edge que usa o perfil dele; a do navegador da pessoa, não.
	static bool DaJanela(int processo) {
		try { using (var p = Process.GetProcessById(processo)) lock (trava) return Comando(p) != null; } catch (ArgumentException) { return false; }
	}

	/// Roda sempre no mesmo fio: a barra de tarefas é um objeto dele.
	static void CuidarDasJanelas() {
		ITaskbarList barra = null;
		for (;;) {
			bool agora;
			lock (trava) { Monitor.Wait(trava, 1500); agora = esconder; }
			try {
				VestirJanela();
				if (agora) {
					Procurar();
					lock (trava) foreach (var j in jogos.Values) {
						if (barra == null) { barra = (ITaskbarList)new TaskbarList(); barra.HrInit(); }
						// 4: volta de minimizada sem ganhar o foco. Minimizada, ela não teria imagem.
						if (IsIconic(j.Janela)) ShowWindow(j.Janela, 4);
						Area a;
						GetWindowRect(j.Janela, out a);
						int limite = System.Windows.Forms.SystemInformation.VirtualScreen.Right;
						// Já estava fora: um ajudante anterior foi encerrado à força, ou há outro programa aberto.
						if (!escondidas.ContainsKey(j.Janela)) escondidas[j.Janela] = a.E >= limite ? new Point(100, 100) : new Point(a.E, a.T);
						// O jogo pode voltar sozinho, e outro programa que fecha devolve as janelas que escondeu.
						if (a.E < limite) {
							SetWindowPos(j.Janela, new IntPtr(1), limite + 100, a.T, 0, 0, SEM_TAMANHO | SEM_FOCO | SEM_ESPERAR);
						}
						// O Windows devolve o botão à barra quando a janela ganha foco.
						barra.DeleteTab(j.Janela);
					}
				} else lock (trava) Devolver(barra);
			} catch (Exception e) { Console.Error.WriteLine(e.Message); }
		}
	}
	static void Devolver(ITaskbarList barra) {
		foreach (var e in escondidas) {
			if (!IsWindow(e.Key)) continue;
			SetWindowPos(e.Key, new IntPtr(1), e.Value.X, e.Value.Y, 0, 0, SEM_TAMANHO | SEM_FOCO | SEM_ESPERAR);
			if (barra != null) barra.AddTab(e.Key);
		}
		escondidas.Clear();
	}

	static void Responder(string pedido, Func<byte[]> fazer) {
		ThreadPool.QueueUserWorkItem(nada => {
			byte[] dados;
			try { dados = fazer(); } catch (Exception e) { Console.Error.WriteLine(e.Message); dados = new byte[0]; }
			try {
				lock (saida) {
					var cabeca = Encoding.ASCII.GetBytes(pedido + " " + dados.Length + "\n");
					fora.Write(cabeca, 0, cabeca.Length);
					fora.Write(dados, 0, dados.Length);
					fora.Flush();
				}
			} catch (IOException) { }
		});
	}

	public static void Rodar() {
		SetProcessDPIAware();
		fora = Console.OpenStandardOutput();
		foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
		var zelador = new Thread(CuidarDasJanelas) { IsBackground = true };
		zelador.SetApartmentState(ApartmentState.STA);
		zelador.Start();
		using (var entrada = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII)) {
			for (string linha; (linha = entrada.ReadLine()) != null;) {
				var p = linha.Split(' ');
				if (p[0] == "listar" && p.Length == 2) Responder(p[1], Listar);
				else if (p[0] == "foto" && p.Length == 4) {
					var janela = new IntPtr(long.Parse(p[2]));
					int largura = int.Parse(p[3]);
					Responder(p[1], () => Foto(janela, largura));
				} else if (p[0] == "icone" && p.Length == 3) lock (trava) {
					perfil = Encoding.UTF8.GetString(Convert.FromBase64String(p[2]));
					icone = Encoding.UTF8.GetString(Convert.FromBase64String(p[1]));
					Monitor.PulseAll(trava);
				} else if (p[0] == "esconder" && p.Length == 2) lock (trava) { esconder = p[1] == "1"; Monitor.PulseAll(trava); }
			}
		}
		// O programa fechou, com jeito ou não.
		lock (trava) {
			esconder = false;
			ITaskbarList barra = null;
			if (escondidas.Count > 0) try { barra = (ITaskbarList)new TaskbarList(); barra.HrInit(); } catch { }
			Devolver(barra);
		}
	}
}
'@
[Cameras]::Rodar()
[Environment]::Exit(0)
