import { Injectable } from '@angular/core';
import { FileViewerService } from './file-viewer.service';

/**
 * Abre ficheiros privados (comprovativos de pagamento, fotos e assinaturas de entrega) no visualizador
 * DENTRO da plataforma. Os ficheiros exigem autenticação, por isso o visualizador pede-os com o token
 * em vez de os abrir por um endereço direto.
 */
@Injectable({ providedIn: 'root' })
export class FilesService {
  constructor(private readonly viewer: FileViewerService) {}

  open(path: string | null | undefined, title = 'Ficheiro'): void {
    this.viewer.show(path, title);
  }
}
