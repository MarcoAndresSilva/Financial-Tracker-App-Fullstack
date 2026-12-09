import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../common/permissions/permissions.service';
import { TransactionDraftDto } from './dto/transaction-draft.dto';
import {
  CategoryOption,
  sanitizeDraft,
  TransactionDraft,
} from './transaction-draft';
import { TransactionExtractor } from './transaction-extractor';

/**
 * "Añadir con IA" (Paso 92). Este servicio NO habla con Claude: verifica
 * permisos, junta lo que el modelo necesita saber (las subcategorías de ESA
 * wallet y la fecha de hoy), le pide el borrador al extractor y limpia lo que
 * vuelve. No guarda nada: el usuario revisa el borrador y lo guarda con el
 * formulario de siempre.
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private prisma: PrismaService,
    private permissions: PermissionsService,
    private extractor: TransactionExtractor,
  ) {}

  async transactionDraft(
    userId: string,
    dto: TransactionDraftDto,
  ): Promise<TransactionDraft> {
    // Antes que nada: el modelo vería los nombres de las categorías.
    await this.permissions.checkWalletMembership(userId, dto.walletId);

    const options = await this.categoryOptions(dto.walletId);
    const today = todayInChileIso();

    try {
      const raw = await this.extractor.extract({
        text: dto.text.trim(),
        options,
        today,
      });
      return sanitizeDraft(raw, { options, today });
    } catch (error) {
      // Cualquier falla del modelo (sin key, sin red, límite, negativa) es
      // "el asistente no está disponible": el formulario manual sigue ahí.
      this.logger.warn(`Borrador con IA falló: ${(error as Error).message}`);
      throw new ServiceUnavailableException(
        'El asistente no está disponible en este momento. Puedes anotarla a mano.',
      );
    }
  }

  /** Las subcategorías de la wallet, con el nombre de su categoría. */
  private async categoryOptions(walletId: string): Promise<CategoryOption[]> {
    const subcategories = await this.prisma.subcategory.findMany({
      where: { category: { walletId } },
      select: { id: true, name: true, category: { select: { name: true } } },
      orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }],
    });
    return subcategories.map((s) => ({
      subcategoryId: s.id,
      category: s.category.name,
      subcategory: s.name,
    }));
  }
}

/** Hoy según el calendario de Chile, 'YYYY-MM-DD'. */
function todayInChileIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
  }).format(new Date());
}
