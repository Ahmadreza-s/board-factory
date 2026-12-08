# Fixed reference firmware

Target: STM32F030K6T6TR, Cortex-M0, 32 KiB flash and 4 KiB RAM. The internal HSI clock is 8 MHz. The fixture samples PA0 and transmits raw ADC values on USART1 PA9 at 9600 baud; PA10 is configured for receive. The PB5 LED is active-low. PA13/PA14 retain SWD.

The generated `hardware.h` and hardware contract come from the checked board pin map. The startup and linker script are specific to this target. The build is freestanding and uses pinned libopencm3 register headers, without depending on newlib or a precompiled firmware image.

From an exported package, with the locked libopencm3 checkout available:

```sh
cmake -S firmware/source -B firmware/rebuild -G Ninja \
  -DCMAKE_SYSTEM_NAME=Generic \
  -DCMAKE_SYSTEM_PROCESSOR=arm \
  -DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY \
  -DCMAKE_C_COMPILER=arm-none-eabi-gcc \
  -DLIBOPENCM3_DIR=/absolute/path/to/libopencm3 \
  -DHARDWARE_HEADER=/absolute/path/to/package/firmware/generated
cmake --build firmware/rebuild
```

Use the compiler and library versions in the package toolchain record and project lock. ELF CPU attributes, initial stack, Thumb reset entry and flash/RAM bounds are checked by the repository runner. Programming a physical board, checking actual clock/baud accuracy, analog performance and telemetry are pending physical tests.
