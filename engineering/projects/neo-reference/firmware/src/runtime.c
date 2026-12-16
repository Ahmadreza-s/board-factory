#include <stddef.h>
#include <stdint.h>
void *memset(void *destination, int value, size_t count) {
    unsigned char *p = destination;
    for (size_t i = 0; i < count; i++)
        p[i] = (unsigned char)value;
    return destination;
}
void *memcpy(void *destination, const void *source, size_t count) {
    unsigned char *p = destination;
    const unsigned char *q = source;
    for (size_t i = 0; i < count; i++)
        p[i] = q[i];
    return destination;
}
extern uint32_t _sidata, _sdata, _edata, _sbss, _ebss;
extern int main(void);
void Reset_Handler(void) {
    uint32_t *from = &_sidata;
    for (uint32_t *p = &_sdata; p < &_edata; p++)
        *p = *from++;
    for (uint32_t *p = &_sbss; p < &_ebss; p++)
        *p = 0;
    *(volatile uint32_t *)0xe000ed08u = 0x08000000u;
    /* PM0214 CPACR: CP10/CP11 full access before any hard-float candidate call. */
    *(volatile uint32_t *)0xe000ed88u |= 0x00f00000u;
    __asm volatile("dsb\nisb" ::: "memory");
    (void)main();
    for (;;)
        __asm volatile("wfi");
}
