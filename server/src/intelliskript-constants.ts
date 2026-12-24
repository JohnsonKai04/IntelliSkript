
/**only set this to true locally: it delays startup so a debugger can attach, and makes overlapping tokens throw. */
export const IsDebugMode: boolean = false;
export const LineTerminatorRegExp = /(?<=\r\n|\r(?!\n)|\n)/g;
/**exactly the same as the above regexp, but it consumes charachters */
export const consumingLineTerminatorRegexp = /(\r\n|\r(?!\n)|\n)/g;