cmake_minimum_required(VERSION 3.20)
project(board_factory_pilot C ASM)
set(CMAKE_C_STANDARD 11)
if(NOT DEFINED LIBOPENCM3_DIR OR NOT DEFINED HARDWARE_HEADER)
  message(FATAL_ERROR "Set LIBOPENCM3_DIR and HARDWARE_HEADER from the validated hardware contract")
endif()
add_executable(application.elf main.c startup.c runtime.c bf_app.c bf_i2c.c bf_adc.c)
target_include_directories(application.elf PRIVATE "${LIBOPENCM3_DIR}/include" "${HARDWARE_HEADER}")
target_compile_definitions(application.elf PRIVATE STM32F0)
target_compile_options(application.elf PRIVATE
  -mcpu=cortex-m0 -mthumb -Os -g -ffreestanding -fno-builtin -fno-common
  -ffunction-sections -fdata-sections -fstack-usage -Wall -Wextra -Werror
  "-ffile-prefix-map=${CMAKE_CURRENT_SOURCE_DIR}=/firmware/source"
  "-ffile-prefix-map=${CMAKE_CURRENT_BINARY_DIR}=/firmware/build"
  "-ffile-prefix-map=${HARDWARE_HEADER}=/firmware/generated"
  "-ffile-prefix-map=${LIBOPENCM3_DIR}=/dependencies/libopencm3")
target_link_options(application.elf PRIVATE -mcpu=cortex-m0 -mthumb -nostdlib
  -T${CMAKE_CURRENT_SOURCE_DIR}/memory.ld -Wl,--gc-sections -Wl,--build-id=none
  -Wl,-Map=${CMAKE_CURRENT_BINARY_DIR}/application.map)
target_link_libraries(application.elf PRIVATE gcc)
set_property(TARGET application.elf APPEND PROPERTY LINK_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/memory.ld")
