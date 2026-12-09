import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../common/permissions/permissions.service';
import { TransactionDraftDto } from './dto/transaction-draft.dto';
import {
  CategoryChoice,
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
    user: { id: string; name: string | null },
    dto: TransactionDraftDto,
  ): Promise<TransactionDraft> {
    const userId = user.id;
    // Antes que nada: el modelo vería los nombres de las categorías.
    await this.permissions.checkWalletMembership(userId, dto.walletId);

    const { categories, options } = await this.walletCategories(dto.walletId);
    const today = todayInChileIso();

    try {
      const raw = await this.extractor.extract({
        text: dto.text.trim(),
        categories,
        options,
        today,
        userName: user.name,
      });
      return sanitizeDraft(raw, { categories, options, today });
    } catch (error) {
      // Cualquier falla del modelo (sin key, sin red, límite, negativa) es
      // "el asistente no está disponible": el formulario manual sigue ahí.
      this.logger.warn(`Borrador con IA falló: ${(error as Error).message}`);
      throw new ServiceUnavailableException(
        'El asistente no está disponible en este momento. Puedes anotarla a mano.',
      );
    }
  }

  /**
   * Las categorías de la wallet (también las que no tienen subcategorías) y
   * sus subcategorías, en una sola consulta.
   */
  private async walletCategories(
    walletId: string,
  ): Promise<{ categories: CategoryChoice[]; options: CategoryOption[] }> {
    const rows = await this.prisma.category.findMany({
      where: { walletId },
      select: {
        id: true,
        name: true,
        subcategories: {
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    });
    return {
      categories: rows.map((c) => ({ categoryId: c.id, name: c.name })),
      options: rows.flatMap((c) =>
        c.subcategories.map((s) => ({
          subcategoryId: s.id,
          categoryId: c.id,
          category: c.name,
          subcategory: s.name,
        })),
      ),
    };
  }
}

/** Hoy según el calendario de Chile, 'YYYY-MM-DD'. */
function todayInChileIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
  }).format(new Date());
}
