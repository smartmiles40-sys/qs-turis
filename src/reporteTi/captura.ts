// src/reporteTi/captura.ts
// -----------------------------------------------------------------------------
// O print da tela (Etapa 1 do "Reportar para o TI").
//
// 1º  Print NATIVO do navegador (getDisplayMedia, "esta aba"): o Chrome pergunta
//     "Permitir?" e fotografa a aba exatamente como está. Instantâneo em qualquer
//     tela. (09/12: o print "redesenhado" travou a Fila de hoje — ~7.400
//     elementos — por mais de 30 s e ainda saiu preto. Não usar como principal.)
// 2º  Se a pessoa recusar ou o navegador não tiver: redesenha a página
//     (modern-screenshot), SÓ em tela leve. Tela pesada → reporte sem print.
//
// Um círculo vermelho marca onde a pessoa clicou com o botão direito.
// -----------------------------------------------------------------------------

/** Elementos do próprio reporte ficam fora do print. */
export const ATRIBUTO_FORA_DO_PRINT = "data-fora-do-print";

/** Acima disso o redesenho trava a tela: melhor ir sem print. */
const MAX_ELEMENTOS_REDESENHO = 3000;

type Clique = { x: number; y: number } | null;

export async function tirarPrint(clique: Clique): Promise<Blob | null> {
  const nativo = await printNativo(clique);
  if (nativo) return nativo;
  if (document.getElementsByTagName("*").length > MAX_ELEMENTOS_REDESENHO) return null;
  return printRedesenhado(clique);
}

function marcarClique(canvas: HTMLCanvasElement, clique: Clique) {
  if (!clique) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const k = canvas.width / window.innerWidth;
  ctx.strokeStyle = "#E5484D";
  ctx.lineWidth = 4 * k;
  ctx.beginPath();
  ctx.arc(clique.x * k, clique.y * k, 22 * k, 0, Math.PI * 2);
  ctx.stroke();
}

const paraJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), "image/jpeg", 0.82));

async function printNativo(clique: Clique): Promise<Blob | null> {
  const md = navigator.mediaDevices as MediaDevices | undefined;
  if (!md?.getDisplayMedia) return null;
  let stream: MediaStream | null = null;
  try {
    stream = await md.getDisplayMedia({
      video: { displaySurface: "browser" },
      audio: false,
      // Chrome: já oferece "esta aba" e só pede o Permitir.
      preferCurrentTab: true,
      selfBrowserSurface: "include",
      surfaceSwitching: "exclude",
      monitorTypeSurfaces: "exclude",
    } as DisplayMediaStreamOptions);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    // Espera um quadro de verdade (o 1º às vezes vem vazio).
    await new Promise((r) => setTimeout(r, 250));
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    const escala = Math.min(1, 1920 / w);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * escala);
    canvas.height = Math.round(h * escala);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    // Só marca o clique se fotografou ESTA aba (mesma proporção da janela).
    const mesmaAba = Math.abs(w / h - window.innerWidth / window.innerHeight) < 0.03;
    if (mesmaAba) marcarClique(canvas, clique);
    return await paraJpeg(canvas);
  } catch {
    return null; // recusou, ou o navegador não deixou
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
  }
}

async function printRedesenhado(clique: Clique): Promise<Blob | null> {
  try {
    const { domToCanvas } = await import("modern-screenshot");
    const w = window.innerWidth, h = window.innerHeight;
    const escala = Math.min(window.devicePixelRatio || 1, 1.5);
    const fundo = getComputedStyle(document.body).backgroundColor || "#ffffff";
    // Página rolada: fotografa até onde a pessoa está e recorta só o que ela via.
    // (Deslocar com transform deixava o print preto — testado 09/12.)
    const sy = Math.min(Math.max(0, Math.round(window.scrollY)), 6000);
    const inteiro = await domToCanvas(document.documentElement, {
      width: w,
      height: h + sy,
      scale: escala,
      backgroundColor: fundo,
      font: false,
      filter: (n) => !(n instanceof Element && n.hasAttribute(ATRIBUTO_FORA_DO_PRINT)),
      timeout: 8000,
    });
    let canvas = inteiro;
    if (sy > 0) {
      canvas = document.createElement("canvas");
      canvas.width = Math.round(w * escala);
      canvas.height = Math.round(h * escala);
      canvas.getContext("2d")?.drawImage(inteiro, 0, -Math.round(sy * escala));
    }
    marcarClique(canvas, clique);
    return await paraJpeg(canvas);
  } catch (e) {
    console.warn("[reporte-ti] print falhou", e);
    return null;
  }
}
