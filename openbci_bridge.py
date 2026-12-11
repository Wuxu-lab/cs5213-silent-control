"""Read one OpenBCI channel and send samples to the local dashboard."""

import argparse
import json
import math
import socket
import time


BOARD_NAMES = {
    "cyton": "CYTON_BOARD",
    "synthetic": "SYNTHETIC_BOARD",
}


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--board", choices=BOARD_NAMES, required=True)
    parser.add_argument("--port", help="USB receiver port")
    parser.add_argument("--check", action="store_true", help="Check the connection and exit")
    parser.add_argument("--channel", type=int, default=1, help="OpenBCI channel number, starting at 1")
    parser.add_argument("--signal-port", type=int, default=5214, help="Local UDP port")
    args = parser.parse_args()
    if args.board == "cyton" and not args.port:
        parser.error("--port is required for the selected receiver")
    if not 1 <= args.signal_port <= 65535:
        parser.error("--signal-port must be in 1–65535")
    return parser, args


class HighPass:
    def __init__(self, sample_rate):
        self.retention = math.exp(-2 * math.pi * 18 / sample_rate)
        self.baseline = None

    def process(self, sample):
        if self.baseline is None:
            self.baseline = sample
        self.baseline = self.retention * self.baseline + (1 - self.retention) * sample
        return sample - self.baseline


def relay(board, channel, sample_rate, destination):
    frame_size = round(sample_rate / 10)
    high_pass = HighPass(sample_rate)
    frame = []
    last_received = time.monotonic()
    announced = False
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as output:
        while True:
            batch = board.get_board_data()[channel]
            now = time.monotonic()
            if batch.size:
                if now - last_received >= 0.5 or batch.size > sample_rate / 2:
                    high_pass = HighPass(sample_rate)
                    frame.clear()
                    batch = batch[-frame_size:]
                last_received = now
            for value in batch:
                if not math.isfinite(value):
                    frame.clear()
                    high_pass = HighPass(sample_rate)
                    continue
                frame.append(high_pass.process(float(value)))
                if len(frame) == frame_size:
                    output.sendto(json.dumps({"samples": frame}).encode(), destination)
                    frame = []
                    if not announced:
                        print("Signal received. Select OpenBCI in the dashboard.", flush=True)
                        announced = True
            time.sleep(0.02)


def main():
    parser, args = parse_args()
    try:
        from brainflow.board_shim import BoardIds, BoardShim, BrainFlowInputParams
    except ImportError:
        parser.exit(1, "Set up BrainFlow using the steps in README.md.\n")

    board_id = getattr(BoardIds, BOARD_NAMES[args.board]).value
    params = BrainFlowInputParams()
    params.serial_port = args.port or ""
    channels = BoardShim.get_exg_channels(board_id)
    if not 1 <= args.channel <= len(channels):
        parser.error(f"--channel must be in 1–{len(channels)} for {args.board}")
    rate = BoardShim.get_sampling_rate(board_id)
    board = BoardShim(board_id, params)
    try:
        print(f"Opening {args.board}, channel {args.channel} at {rate} Hz…", flush=True)
        board.prepare_session()
        if args.board == "cyton":
            settings = board.config_board(f"x{args.channel}060100X")
            if "Success" not in settings:
                raise RuntimeError(f"Could not configure channel {args.channel}: {settings.strip()}")
            for unused in range(1, 9):
                if unused != args.channel:
                    board.config_board(str(unused))
        board.start_stream()
        if args.check:
            time.sleep(1)
            count = board.get_board_data_count()
            if count < rate // 2:
                raise RuntimeError(f"Received only {count} packets")
            print(f"Received {count} packets in one second.")
        else:
            relay(board, channels[args.channel - 1], rate, ("127.0.0.1", args.signal_port))
    except KeyboardInterrupt:
        pass
    except Exception as error:
        parser.exit(1, f"OpenBCI connection failed: {error}\n")
    finally:
        if board.is_prepared():
            board.release_session()


if __name__ == "__main__":
    main()
