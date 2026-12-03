/** Mensajes de las reglas de versiones y registros (formularios-dinamicos.md §15). */
export const MSJ_CON_REGISTROS_ESTRUCTURA = (n: number) =>
  `El formulario tiene ${n} registro(s): solo se puede editar el texto de las preguntas. Para agregar, quitar o cambiar preguntas crea una versión nueva.`
export const MSJ_CON_REGISTROS_ELIMINAR = (n: number) =>
  `No se puede eliminar: el formulario tiene ${n} registro(s). Desactívalo en su lugar.`
export const MSJ_VERSION_ANTERIOR = 'Es una versión anterior: solo se puede cambiar el texto y el orden de sus preguntas.'
export const MSJ_ELIMINAR_ANTERIOR = 'Solo se puede eliminar la versión vigente del formulario.'
