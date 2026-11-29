from itertools import product

W, H, GAP, SCALE = 620, 184, 9, 3

def row_groups(ratios, main, cross, gap, ink_weights=None):
    for dividers in product((False,True),repeat=len(ratios)-1):
        starts=[0]+[i+1 for i,divide in enumerate(dividers) if divide]+[len(ratios)]
        groups=[ratios[a:b] for a,b in zip(starts,starts[1:])]
        heights=[(main-gap*(len(group)-1))/sum(group) for group in groups]
        budget=cross-gap*(len(groups)-1)
        # Equalize the smallest printed short edge until a group fills its row.
        weights=([min(ink_weights[a:b]) for a,b in zip(starts,starts[1:])] if ink_weights is not None
                 else [min(min(1.0,ratio) for ratio in group) for group in groups])
        lower,upper=0.0,max(h*k for h,k in zip(heights,weights))
        for _ in range(25):
            level=(lower+upper)/2
            cost=sum(min(h,level/k) for h,k in zip(heights,weights))
            if cost<=budget:
                lower=level
            else:
                upper=level
        sizes=[min(h,lower/k) for h,k in zip(heights,weights)]
        if sum(sizes)>budget+1e-4:
            continue
        y=(cross-sum(sizes)-gap*(len(groups)-1))/2
        boxes=[]
        for group,height in zip(groups,sizes):
            widths=[height*ratio for ratio in group]
            x=(main-sum(widths)-gap*(len(group)-1))/2
            for width in widths:
                boxes.append((x,y,width,height))
                x+=width+gap
            y+=height+gap
        yield boxes

def choose(images):
    ratios=[image.width/image.height for image in images]
    layouts=[("rows",rows) for rows in row_groups(ratios,W,H,GAP)]
    layouts.extend(("columns",[(y,x,h,w) for x,y,w,h in rows])
                   for rows in row_groups([1/r for r in ratios],H,W,GAP))
    def score(choice):
        boxes=choice[1]
        return (round(min(min(w,h) for _,_,w,h in boxes),3),
                round(sum(w*h for _,_,w,h in boxes),3))
    return max(layouts,key=score)
