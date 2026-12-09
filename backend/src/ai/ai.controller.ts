import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AiService } from './ai.service';
import { TransactionDraftDto } from './dto/transaction-draft.dto';

@UseGuards(AuthGuard('jwt'))
@Controller('ai')
export class AiController {
  constructor(private aiService: AiService) {}

  /** Frase → borrador de transacción. No guarda nada (Paso 92). */
  @Post('transaction-draft')
  transactionDraft(
    @CurrentUser('id') id: string,
    @CurrentUser('name') name: string | null,
    @Body() dto: TransactionDraftDto,
  ) {
    return this.aiService.transactionDraft({ id, name }, dto);
  }
}
