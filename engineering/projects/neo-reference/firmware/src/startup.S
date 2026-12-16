.syntax unified
.cpu cortex-m4
.thumb
.section .isr_vector,"a",%progbits
.balign 512
.global neo_vectors
neo_vectors:
.word _estack
.word Reset_Handler
.word Fatal_Handler
.word Fatal_Handler
.word Fatal_Handler
.word Fatal_Handler
.word Fatal_Handler
.word 0,0,0,0
.word Fatal_Handler
.word Fatal_Handler
.word 0
.word Fatal_Handler
.word SysTick_Handler
/* RM0440/ST device IRQ enums: DMA1_CH1=11,USART2=38,USART3=39. */
.rept 11
.word Fatal_Handler
.endr
.word DMA1_Channel1_IRQHandler
.rept 26
.word Fatal_Handler
.endr
.word USART2_IRQHandler
.word USART3_IRQHandler
.rept 72
.word Fatal_Handler
.endr
.size neo_vectors, .-neo_vectors
