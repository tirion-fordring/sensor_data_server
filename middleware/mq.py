import gzip
import json
import uuid

import pika

class MouseTraceQueue:
    def __init__(self):
        parameters = pika.URLParameters("amqp://mitty:ybmYBM1998@81.70.252.108:5672/%2F")
        parameters.heartbeat = 60
        parameters.blocked_connection_timeout = 30

        self.connection = pika.BlockingConnection(parameters)
        self.channel = self.connection.channel()

        self.channel.queue_declare(
            queue="mouse_trace",
            durable=True,
        )

        self.channel.basic_qos(prefetch_count=1)

    def publish(self, first: str, full: str):
        """放入一组轨迹。first/full 是 generate_trace() 返回的字符串。"""
        trace_id = uuid.uuid4().hex

        payload = {
            "id": trace_id,
            "first": first,
            "full": full,
        }

        body = gzip.compress(
            json.dumps(
                payload,
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode("utf-8")
        )

        self.channel.basic_publish(
            exchange="",
            routing_key="mouse_trace",
            body=body,
            properties=pika.BasicProperties(
                delivery_mode=2,  # 消息持久化
                content_type="application/json",
                content_encoding="gzip",
                message_id=trace_id,
            ),
        )

        return trace_id

    def get(self):
        """领取一组轨迹；暂时不从队列删除。"""
        method, properties, body = self.channel.basic_get(
            queue="mouse_trace",
            auto_ack=False,
        )

        if method is None:
            return None

        payload = json.loads(
            gzip.decompress(body).decode("utf-8")
        )

        return method.delivery_tag, payload

    def ack(self, delivery_tag):
        """业务处理成功后删除消息。"""
        self.channel.basic_ack(delivery_tag=delivery_tag)

    def retry(self, delivery_tag):
        """业务处理失败，放回队列。"""
        self.channel.basic_nack(
            delivery_tag=delivery_tag,
            requeue=True,
        )

    def close(self):
        if self.connection.is_open:
            self.connection.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self.close()