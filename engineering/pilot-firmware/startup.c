#include <stdint.h>
extern uint32_t _stack, _sidata, _data, _edata, _bss, _ebss;
int main(void);
void Reset_Handler(void);
void SysTick_Handler(void);
void Fault_Handler(void);
__attribute__((section(".vectors"), used))
const uintptr_t vectors[48] = {
    [0] = (uintptr_t)&_stack, [1] = (uintptr_t)Reset_Handler,
    [2] = (uintptr_t)Fault_Handler, [3] = (uintptr_t)Fault_Handler,
    [11] = (uintptr_t)Fault_Handler, [14] = (uintptr_t)Fault_Handler,
    [15] = (uintptr_t)SysTick_Handler, [16 ... 47] = (uintptr_t)Fault_Handler,
};
void Reset_Handler(void) {
    volatile uint32_t *source = &_sidata;
    for (volatile uint32_t *target = &_data; target < &_edata; ++target) *target = *source++;
    for (volatile uint32_t *target = &_bss; target < &_ebss; ++target) *target = 0;
    (void)main(); Fault_Handler();
}
