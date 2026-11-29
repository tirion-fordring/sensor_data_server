from time import sleep

from process.akamai import Akamai

if __name__ == '__main__':
    akamai = Akamai()
    sleep(17)
    akamai.get_data()