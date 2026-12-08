import random
from time import sleep
from middleware.mq import MouseTraceQueue
from process.akamai import Akamai

if __name__ == '__main__':
    with MouseTraceQueue() as queue:
        akamai = Akamai(queue)
        sleep(random.randint(17,22))
        akamai.get_data()