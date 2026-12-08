#include <stdint.h>

extern uint32_t _stack, _sidata, _data, _edata, _bss, _ebss;
int main(void);
void Reset_Handler(void);
static void Default_Handler(void) { for (;;) {} }

__attribute__((section(".vectors"), used))
const uintptr_t vectors[48] = {
    [0] = (uintptr_t)&_stack,
    [1] = (uintptr_t)Reset_Handler,
    [2] = (uintptr_t)Default_Handler, /* NMI */
    [3] = (uintptr_t)Default_Handler, /* HardFault */
    [11] = (uintptr_t)Default_Handler, /* SVCall */
    [14] = (uintptr_t)Default_Handler, /* PendSV */
    [15] = (uintptr_t)Default_Handler, /* SysTick */
    [16 ... 47] = (uintptr_t)Default_Handler,
};

void Reset_Handler(void) {
    volatile uint32_t *source = &_sidata;
    for (volatile uint32_t *destination = &_data; destination < &_edata; ++destination)
        *destination = *source++;
    for (volatile uint32_t *destination = &_bss; destination < &_ebss; ++destination)
        *destination = 0;
    (void)main();
    for (;;) {}
}
