"""Shared: predicted grid cell (column, slot) for each play-by-play row."""
def assign(rows):
    """rows: list of dicts (PlayByPlay rows of one game). Returns {event_seq: (half_key, col, slot)} for PA rows,
    and per team the set of used cells. half_key = 'top'/'bottom' (which team bats)."""
    out = {}
    for half in ('top', 'bottom'):
        col, used, last_inning = 0, set(), None
        for r in rows:
            if r['half'] != half or str(r['is_pa']) != '1':
                continue
            if r['inning'] != last_inning:
                col += 1
                used = set()
                last_inning = r['inning']
            slot = int(r['lineup_slot'])
            if slot in used:
                col += 1
                used = set()
            used.add(slot)
            out[r['event_seq']] = (half, col, slot)
    return out
