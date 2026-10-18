/** Presentation only: keep source records intact while removing import commentary. */
export function archiveLabel(value?: string | null): string {
  return (value || '')
    .replace(/[（(][^（）()\n]*(?:推定|推断|待确认|未确认)[^（）()\n]*[）)]/g, '')
    .replace(/（\s*）|\(\s*\)/g, '')
    .trim();
}

export function archiveContent(value: string): string {
  return value.split(/\n\s*\n/).map(paragraph => paragraph.split('\n')
    .filter(line => !/^(任期判断|名单处理|判断依据|推断依据|任期依据|履职边界|资料说明)[：:]/.test(line.trim()))
    .map(line => line.split(/(?<=[。！？])/)
      .filter(sentence => !/未据此确认|未确认完成|不认定为|不把每项职责|不据此|可推定|优先判断|据此记载|文件没有细分/.test(sentence))
      .join(''))
    .map(line => archiveLabel(line).replace(/^任职判断[：:]/, '任职：'))
    .filter(Boolean).join('\n'))
    .filter(Boolean).join('\n\n');
}
