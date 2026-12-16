#ifndef NEO_MEMORY_H
#define NEO_MEMORY_H
#include <stddef.h>
/* Implemented by freestanding startup support; host tests use their native libc. */
void *memcpy(void *destination, const void *source, size_t count);
void *memset(void *destination, int value, size_t count);
#endif
