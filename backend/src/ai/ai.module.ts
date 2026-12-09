import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PermissionsModule } from '../common/permissions/permissions.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { TransactionExtractor } from './transaction-extractor';

/** Funciones con IA (Paso 92): por ahora, el borrador de transacción. */
@Module({
  imports: [PrismaModule, PermissionsModule],
  controllers: [AiController],
  providers: [AiService, TransactionExtractor],
})
export class AiModule {}
