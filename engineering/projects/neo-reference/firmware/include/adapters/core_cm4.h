/* Project-owned register-declaration adapter, NOT an implementation of CMSIS Core.
 * The unmodified ST device header needs only these volatile type qualifiers here.
 * Cortex startup/SysTick access is implemented explicitly in startup.c/main.c. */
#ifndef NEO_CMSIS_REGISTER_TYPES
#define NEO_CMSIS_REGISTER_TYPES
#include <stdint.h>
#define __IO volatile
#define __I volatile const
#define __O volatile
#endif
