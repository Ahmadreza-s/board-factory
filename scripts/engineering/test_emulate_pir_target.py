import struct
import unittest

from emulate_pir_target import FLASH, FLASH_SIZE, RAM, RAM_SIZE, flash_image


def minimal_elf():
    header = bytearray(52 + 32)
    header[:7] = b"\x7fELF\x01\x01\x01"
    struct.pack_into("<HHIIII", header, 16, 2, 40, 1, FLASH + 65, 52, 0)
    struct.pack_into("<HH", header, 42, 32, 1)
    data = bytearray(80)
    struct.pack_into("<III", data, 0, RAM + RAM_SIZE, FLASH + 65, FLASH + 67)
    struct.pack_into("<I", data, 60, FLASH + 69)
    struct.pack_into("<8I", header, 52, 1, len(header), FLASH, FLASH, 80, 80, 5, 4)
    return header + data


class FlashImageTests(unittest.TestCase):
    def test_loads_declared_flash_and_returns_linked_thumb_vectors(self):
        elf = minimal_elf()
        image, stack, reset, fault, systick = flash_image(elf)
        self.assertEqual(len(image), FLASH_SIZE)
        self.assertEqual(image[:80], elf[84:])
        self.assertEqual(image[80:], b"\xff" * (FLASH_SIZE - 80))
        self.assertEqual(
            (stack, reset, fault, systick),
            (RAM + RAM_SIZE, FLASH + 65, FLASH + 67, FLASH + 69),
        )

    def test_does_not_execute_vectors_from_non_executable_segment(self):
        elf = minimal_elf()
        struct.pack_into("<I", elf, 52 + 24, 4)
        with self.assertRaisesRegex(ValueError, "executable Thumb address"):
            flash_image(elf)

    def test_does_not_accept_a_handler_in_unpopulated_flash(self):
        elf = minimal_elf()
        struct.pack_into("<I", elf, 84 + 60, FLASH + 101)
        with self.assertRaisesRegex(ValueError, "executable Thumb address"):
            flash_image(elf)

    def test_rejects_truncated_file_backed_segment(self):
        with self.assertRaisesRegex(ValueError, "escapes flash"):
            flash_image(minimal_elf()[:-1])


if __name__ == "__main__":
    unittest.main()
