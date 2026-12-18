import { Global, Module } from "@nestjs/common";
import { MailService } from "./mail.service.js";
import { MailWorkerController } from "./mail-worker.controller.js";
@Global()
@Module({
  controllers: [MailWorkerController],
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
