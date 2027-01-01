import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export interface ViewerRequest {
  /** Caminho devolvido pela API, ex: '/api/files/payments/<uuid>.pdf'. */
  path: string;
  title: string;
}

/**
 * Pede ao visualizador (<app-file-viewer>, que vive no Shell) para mostrar um ficheiro privado
 * dentro da plataforma, sem sair da página.
 */
@Injectable({ providedIn: 'root' })
export class FileViewerService {
  private readonly requestSubject = new BehaviorSubject<ViewerRequest | null>(null);
  readonly request$ = this.requestSubject.asObservable();

  show(path: string | null | undefined, title = 'Ficheiro'): void {
    if (!path) return;
    this.requestSubject.next({ path, title });
  }

  close(): void {
    this.requestSubject.next(null);
  }
}
