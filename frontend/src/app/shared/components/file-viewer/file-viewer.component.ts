import { ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { FileViewerService, ViewerRequest } from '../../../core/services/file-viewer.service';
import { mediaUrl } from '../../../core/utils/media-url';

type ViewerKind = 'image' | 'pdf' | 'other';

/** Páginas de PDF desenhadas no diálogo (o resto vê-se descarregando o ficheiro). */
const MAX_PDF_PAGES = 10;

/**
 * Diálogo que mostra um ficheiro privado (imagem ou PDF) sem sair da plataforma. Vive no Shell e reage ao
 * FileViewerService. Em ecrãs pequenos ocupa o ecrã todo. Fecha com Esc, clicando fora ou no X.
 *
 * Os PDFs são desenhados com o pdf.js (carregado só quando se abre um PDF), porque uma moldura <iframe> com
 * PDF só funciona nos computadores: em telemóveis fica em branco ou mostra só a primeira página.
 */
@Component({
  selector: 'app-file-viewer',
  templateUrl: './file-viewer.component.html',
})
export class FileViewerComponent implements OnInit, OnDestroy {
  @ViewChild('pdfPages') pdfPages?: ElementRef<HTMLDivElement>;

  request: ViewerRequest | null = null;
  loading = false;
  errorMessage: string | null = null;
  kind: ViewerKind | null = null;
  imageUrl: SafeUrl | null = null;
  hasFile = false;

  pdfBusy = false;
  pdfFailed = false;
  pdfHiddenPages = 0;
  readonly maxPdfPages = MAX_PDF_PAGES;

  private readonly subscription = new Subscription();
  private fetchSubscription: Subscription | null = null;
  private objectUrl: string | null = null;
  /** Cada pedido novo invalida o desenho do PDF anterior que ainda esteja a meio. */
  private renderToken = 0;

  constructor(
    private readonly viewer: FileViewerService,
    private readonly http: HttpClient,
    private readonly sanitizer: DomSanitizer,
    private readonly cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.subscription.add(this.viewer.request$.subscribe((request) => this.onRequest(request)));
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
    this.release();
  }

  close(): void {
    this.viewer.close();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.request) this.close();
  }

  openInNewTab(): void {
    if (this.objectUrl) window.open(this.objectUrl, '_blank');
  }

  download(): void {
    if (!this.objectUrl || !this.request) return;
    const link = document.createElement('a');
    link.href = this.objectUrl;
    link.download = this.request.path.split('/').pop() ?? 'ficheiro';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  private onRequest(request: ViewerRequest | null): void {
    this.release();
    this.request = request;
    if (!request) return;

    document.body.style.overflow = 'hidden'; // a página por trás deixa de deslizar
    this.loading = true;
    this.fetchSubscription = this.http.get(mediaUrl(request.path), { responseType: 'blob' }).subscribe({
      next: (blob) => this.show(blob),
      error: (err: HttpErrorResponse) => {
        this.loading = false;
        this.errorMessage =
          err.status === 403 || err.status === 404
            ? 'Não tem acesso a este ficheiro, ou ele já não existe.'
            : 'Não foi possível abrir o ficheiro. Tente outra vez.';
      },
    });
  }

  private show(blob: Blob): void {
    // Os endereços blob: são criados por nós a partir da resposta autenticada da API, por isso são seguros.
    this.objectUrl = URL.createObjectURL(blob);
    this.hasFile = true;
    this.loading = false;

    if (blob.type.startsWith('image/')) {
      this.kind = 'image';
      this.imageUrl = this.sanitizer.bypassSecurityTrustUrl(this.objectUrl);
    } else if (blob.type === 'application/pdf') {
      this.kind = 'pdf';
      this.pdfBusy = true;
      this.cdr.detectChanges(); // cria o contentor das páginas antes de desenhar nele
      void this.renderPdf(blob, this.renderToken);
    } else {
      this.kind = 'other';
    }
  }

  private async renderPdf(blob: Blob, token: number): Promise<void> {
    try {
      // Versão "legacy": funciona também em telemóveis e browsers mais antigos. Só se descarrega ao abrir um PDF.
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('assets/pdfjs/pdf.worker.min.js', document.baseURI).toString();

      const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
      const host = this.pdfPages?.nativeElement;
      if (token !== this.renderToken || !host) {
        void doc.destroy();
        return;
      }

      host.innerHTML = '';
      const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
      const width = Math.min(host.clientWidth || 800, 900);
      const ratio = window.devicePixelRatio || 1;

      for (let n = 1; n <= pages; n++) {
        const page = await doc.getPage(n);
        if (token !== this.renderToken) return;

        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (width / base.width) * ratio });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${width}px`;
        canvas.style.maxWidth = '100%';
        canvas.style.height = 'auto';
        canvas.className = 'bg-white shadow';
        canvas.setAttribute('aria-label', `Página ${n} de ${doc.numPages}`);
        host.appendChild(canvas);

        const context = canvas.getContext('2d');
        if (!context) throw new Error('canvas indisponível');
        await page.render({ canvasContext: context, viewport }).promise;
      }

      this.pdfHiddenPages = doc.numPages - pages;
    } catch {
      if (token === this.renderToken) this.pdfFailed = true;
    } finally {
      if (token === this.renderToken) {
        this.pdfBusy = false;
        this.cdr.detectChanges();
      }
    }
  }

  private release(): void {
    this.renderToken++;
    this.fetchSubscription?.unsubscribe();
    this.fetchSubscription = null;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    this.kind = null;
    this.imageUrl = null;
    this.hasFile = false;
    this.loading = false;
    this.errorMessage = null;
    this.pdfBusy = false;
    this.pdfFailed = false;
    this.pdfHiddenPages = 0;
    document.body.style.overflow = '';
  }
}
