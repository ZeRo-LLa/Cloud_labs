// Точка входу Lambda: підключає логіку приймача до черги SQS.
// AWS SDK v3 входить до складу runtime Node.js, окремо його пакувати не треба.
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { createHandler } from './app.mjs';

const sqs = new SQSClient({}); // створюється один раз на екземпляр функції і повторно використовується

async function enqueue(messageBody, sensorType) {
  const result = await sqs.send(
    new SendMessageCommand({
      QueueUrl: process.env.QUEUE_URL,
      MessageBody: messageBody,
      // тип датчика як атрибут: потрібен для можливої маршрутизації за типом у наступних завданнях
      MessageAttributes: { sensor_type: { DataType: 'String', StringValue: sensorType } },
    })
  );
  return result.MessageId;
}

export const handler = createHandler({ enqueue, apiKey: process.env.API_KEY });
