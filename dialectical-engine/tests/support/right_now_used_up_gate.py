"""A used-up gate, told by the REAL gate program minute by minute (tests/support/rightNowUsedUpGate.ts).

A dear AI and a cheap one share the gate. The gate answers calls until it refuses the dear AI's; then, for each minute of the story read
from the command line, what happens in it happens and the gate's own /state and /remaining answers are printed:
  "start"   a debate's Start asks the dear AI, and the gate refuses that check;
  "small"   a call of the cheap AI is taken and answered;
  "running" a call of the cheap AI is still running when the gate is asked, and its company then turns it away without billing it.

Offline only: temporary directories, a fake dispatch function. No private files, real keys, real ledgers or upstream calls.
"""
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'unit'))
from preview_budget_authority_fixture import HOST, MIMO, PEER, QWEN, SCOPE, Gate, body, load_bridge  # noqa: E402

bridge = load_bridge()
SafetyError = bridge.helper.SafetyError
USED_UP = 'TEAM_DAILY_BUDGET_REACHED'


def answers(gate):
    """What one pass of the counts asks a gate, as the gate's server answers it."""
    state = bridge.state_answer(bridge.state_snapshot(gate.private, gate.go_path, slots=gate.slots, now=gate.clock, host=HOST,
                                                      platform='linux'), {'scope_id': SCOPE}, PEER)
    remaining = bridge.remaining_report(gate.private, gate.go_path, {'scope_id': SCOPE, 'daily_pot': True}, slots=gate.slots,
                                        now=gate.clock, uid=PEER)
    return {'state': state, 'remaining': remaining}


def refused(gate, name):
    """Whether the gate refuses a call of the dear AI for its day's limit; any other refusal is an error of this story."""
    try:
        gate.call(name, charge='0.0275', value=body(model=MIMO))
    except SafetyError as error:
        if str(error) != USED_UP:
            raise
        return True
    return False


def story(start, minutes):
    gate = Gate(bridge, enabled_models=[MIMO, QWEN])
    try:
        gate.clock.set(start)
        gate.ready()
        used = 0
        while not refused(gate, 'use-%d' % used):
            used += 1
        told = []
        for number, happens in enumerate(minutes):
            gate.clock.set((datetime.fromisoformat(start) + timedelta(minutes=number)).isoformat())
            check, said = None, []
            if 'start' in happens:
                if not refused(gate, 'start-%d' % number):
                    raise AssertionError('the gate was not used up')
                check = gate.clock().isoformat()
            if 'small' in happens:
                gate.call('small-%d' % number, charge='0.0001', value=body(model=QWEN))
            if 'running' in happens:
                def turned_away(_sent, _key):
                    said.append(answers(gate))
                    return 429, {'error': {'message': 'Model busy, retry later'}}
                try:
                    gate.call('running-%d' % number, dispatch=turned_away, value=body(model=QWEN))
                except SafetyError:
                    pass
            told.append({'at': gate.clock().isoformat(), 'refused_check_at': check, **(said[0] if said else answers(gate))})
        return told
    finally:
        gate.close()


if __name__ == '__main__':
    print(json.dumps(story(sys.argv[1], json.loads(sys.argv[2])), default=str))
