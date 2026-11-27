/** Small, explicit course aliases; no token guessing or fuzzy disclosure across permissions. */
const aliases:Record<string,string>={'高数':'高等数学','线代':'线性代数','数构':'数据结构','程设':'程序设计','大物':'大学物理','工图':'工程制图'};
export function searchTerms(q:string):string[]{return q.normalize('NFKC').toLocaleLowerCase().replace(/([\u3400-\u9fff])(pptx?|pdf|docx?|xlsx?)(?=\s|$)/g,'$1 $2').trim().split(/\s+/).filter(Boolean);}
export function matchesTerms(text:string,terms:string[]):boolean{const value=text.normalize('NFKC').toLocaleLowerCase();return terms.every(term=>value.includes(term)||Boolean(aliases[term]&&value.includes(aliases[term])));}
