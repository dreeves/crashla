// A Python prelude for quals that run data/slurp.py's main() offline on the
// newest snapshots, as quals/slurp-release-metadata.qual.mjs does: NHTSA is
// never fetched, and the run reads and writes temporary copies of
// data/incidents.js, data/vmt.js and data/faultfrac.csv (slurp's own fault
// sync included, so a qual can tell which files a stopped run rewrote).
//
//   ROWS                the newest snapshots' rows, parsed as a live fetch is
//   run_main(extra=(), fault_text=None, **patch)
//                       main() on ROWS + extra, with the copy of
//                       data/faultfrac.csv replaced by fault_text if given and
//                       the slurp module attributes in patch set for the run;
//                       returns {'stop': the AssertionError's text or '',
//                       'changed': the copies the run rewrote, 'incidents':
//                       the INCIDENT_DATA it wrote, 'pending': the
//                       PENDING_INCIDENT_DATA it wrote (the in-scope incidents
//                       no line counts yet, since 2026-11-21), 'vmt' and
//                       'ghost': the rows of the two segments of data/vmt.js
//                       it built (build_vmt_csv()'s analysis rows and
//                       ghost_vmt_csv()'s, each a dict by column), 'roadway':
//                       the ROADWAY_CLASS table it wrote into
//                       data/incidents.js (each Roadway Type's class, since
//                       2026-11-21); each of the five None for a run that
//                       stops}
//   template(month)     a driverless Waymo 5-Day filing of <month> that slurp
//                       counts on its own and that nothing reviewed names
//                       (no reviewed table, and no narrative tripwire once
//                       its Report ID is new: teleoperator, safety driver,
//                       occupancy, second AV and, since 2026-11-21, airbag),
//                       so a copy under new IDs is an ordinary new report
//   clone(row, rid, **fields)
//                       that copy, with Report ID and Same Incident ID rid
//                       and, unless <fields> gives a Narrative, a narrative
//                       of its own: the row's with a closing sentence that
//                       names the copy (since 2026-12-18: slurp stops on a
//                       narrative that reports of two crashes carry,
//                       NARRATIVE_COPIES, and a new report of another crash
//                       has its own)
export const SLURP_OFFLINE_PY = String.raw`
import collections, csv, datetime, importlib.util, io, json, pathlib, tempfile
from email.utils import format_datetime
spec = importlib.util.spec_from_file_location('slurp_offline', 'data/slurp.py')
slurp = importlib.util.module_from_spec(spec); spec.loader.exec_module(slurp)
ROWS = slurp.newest_snapshot_rows()
TEXT = {name: pathlib.Path('data', name).read_text() for name in ('incidents.js', 'vmt.js', 'faultfrac.csv')}
def _segment(text, start, end):
    b = text.index(start) + len(start)
    return text[b:text.index(end, b)]
_modified = _segment(TEXT['incidents.js'], '/* NHTSA_MODIFIED_DATE_START */', '/* NHTSA_MODIFIED_DATE_END */').strip('"')
_lm = format_datetime(datetime.datetime.fromisoformat(_modified + 'T12:00:00+00:00'), usegmt=True)
HEADERS = {slurp.NHTSA_ADS_CSV_URL: (_lm, None), slurp.NHTSA_ADS_ARCHIVE_URL: (_lm, None)}
def run_main(extra=(), fault_text=None, **patch):
    names = ('fetch_nhtsa_csv', 'INCIDENT_JS', 'VMT_JS', 'FAULT_INPUT', 'build_vmt_csv', 'ghost_vmt_csv', *patch)
    # Each name is one data/slurp.py defines (until 2026-11-04 a patch of a
    # name it does not define was set and later restored as None, and the run
    # it was for patched nothing slurp reads).
    undefined_names = [k for k in names if not hasattr(slurp, k)]
    assert undefined_names == [], (f"Replicata: run slurp.main() offline (quals/slurp-offline.mjs run_main) with {sorted(patch)} patched. "
                                   f"Expectata: each a name data/slurp.py defines. Resultata: it defines none of {undefined_names}.")
    saved = {k: getattr(slurp, k) for k in names}
    with tempfile.TemporaryDirectory() as d:
        d = pathlib.Path(d)
        start = {'incidents.js': TEXT['incidents.js'], 'vmt.js': TEXT['vmt.js'],
                 'faultfrac.csv': TEXT['faultfrac.csv'] if fault_text is None else fault_text}
        for name, text in start.items(): (d / name).write_text(text)
        slurp.fetch_nhtsa_csv = lambda stamp: (list(ROWS) + list(extra), HEADERS)
        slurp.INCIDENT_JS, slurp.VMT_JS, slurp.FAULT_INPUT = d / 'incidents.js', d / 'vmt.js', d / 'faultfrac.csv'
        for k, v in patch.items(): setattr(slurp, k, v)
        # The two segments of data/vmt.js as the run builds them (whatever the
        # patch made of the two builders), recorded as they are returned
        built = {}
        build, ghost = slurp.build_vmt_csv, slurp.ghost_vmt_csv
        slurp.build_vmt_csv = lambda *args: built.setdefault('vmt', build(*args))
        slurp.ghost_vmt_csv = lambda *args: built.setdefault('ghost', ghost(*args))
        try:
            slurp.main(); stop = ''
        except AssertionError as e:
            stop = str(e)
        finally:
            for k, v in saved.items(): setattr(slurp, k, v)
        changed = sorted(name for name, text in start.items() if (d / name).read_text() != text)
        written = (d / 'incidents.js').read_text()
        records = lambda name: json.loads(_segment(written, f'/* {name}_START */', f'/* {name}_END */')) if stop == '' else None
        incidents, pending, roadway = records('INCIDENT_DATA'), records('PENDING_INCIDENT_DATA'), records('ROADWAY_CLASS')
        rows = lambda name: list(csv.DictReader(io.StringIO(built[name]))) if stop == '' else None
    return {'stop': stop, 'changed': changed, 'incidents': incidents, 'pending': pending, 'vmt': rows('vmt'), 'ghost': rows('ghost'),
            'roadway': roadway}
_filed = slurp.filed_incident_rows(ROWS)
_versions = collections.Counter(r['Report ID'] for r in _filed)
_reports = collections.Counter(r['Same Incident ID'] for r in _filed)
_REVIEWED = set()
for _name in ('OPERATOR_TYPE_OVERRIDE', 'TELEOP_DRIVEN_REPORTS', 'REMOTE_LANGUAGE_ADS_DRIVEN',
              'SAFETY_DRIVER_LANGUAGE_ADS_DRIVEN', 'PASSENGER_OVERRIDE', 'OCCUPANCY_LANGUAGE_REVIEWED',
              'SPLIT_SAME_INCIDENT_REPORTS', 'SUPERSEDED_REPORTS', 'LOCATION_OVERRIDE', 'SEVERITY_OVERRIDE',
              'AIRBAG_OVERRIDE', 'AIRBAG_LANGUAGE_REVIEWED', 'VEHICLES_INVOLVED', 'SECOND_INVOLVEMENTS',
              'SECOND_AV_REVIEWED', 'MISFILED_ADS_REPORTS', 'NON_ADS_FILE_EXCLUDED'):
    # Each table read, never assumed (until 2026-11-04 a table data/slurp.py
    # no longer defined added no Report IDs, so template() could pick a report
    # it names).
    assert hasattr(slurp, _name), (f"Replicata: collect the Report IDs data/slurp.py's reviewed tables name (quals/slurp-offline.mjs, _REVIEWED). "
                                   f"Expectata: data/slurp.py defines {_name}. Resultata: it does not.")
    _REVIEWED |= set(getattr(slurp, _name))
def _trips(r):
    probe = dict(r, **{'Report ID': 'synthetic-probe'})
    # The airbag tripwire reads a row with its crash's Report ID (a second AV's
    # row is filed under another report's); a probe is its own crash.
    for check in (slurp.check_teleop_classified, slurp.check_safety_driver_classified, slurp.check_occupancy_classified,
                  slurp.check_second_av_classified, lambda row: slurp.check_airbag_classified(row, row['Report ID'])):
        try: check(probe)
        except AssertionError: return True
    return False
def template(month):
    label = datetime.date.fromisoformat(month + '-01').strftime('%b-%Y').upper()
    eligible = [r for r in _filed
                if r['Reporting Entity'] == 'Waymo LLC' and r['Report Type'].strip() == '5-Day'
                and r['Incident Date'].strip() == label and r['Driver / Operator Type'].strip() == 'None'
                and slurp.is_public_service_incident(r) and r['City'].strip() and r['State'].strip()
                and r['Highest Injury Severity Alleged'].strip() != 'Unknown'
                and _versions[r['Report ID']] == 1 and _reports[r['Same Incident ID']] == 1
                and r['Report ID'] not in _REVIEWED and r['Same Incident ID'] not in _REVIEWED
                and not _trips(r)]
    assert eligible, ('no template filing for', month)
    return min(eligible, key=lambda r: r['Report ID'])
def clone(row, rid, **fields):
    c = dict(row)
    c.update({'Report ID': rid, 'Same Incident ID': rid})
    if 'Narrative' not in fields:
        own = row['Narrative'] + f' (Synthetic report {rid}.)'
        # The closing sentence trips no narrative tripwire the row does not (a
        # Report ID that holds a tripwire's word would stop the copy's run for
        # a reason no qual means: give such a copy its Narrative).
        assert _trips(dict(row, Narrative=own)) == _trips(row), (
            f"Replicata: copy report {row['Report ID']} as {rid} (quals/slurp-offline.mjs clone()). Expectata: the copy's closing "
            f"sentence, which names it, trips no narrative tripwire of data/slurp.py. Resultata: it trips one.")
        c['Narrative'] = own
    c.update(fields)
    return c
`;
