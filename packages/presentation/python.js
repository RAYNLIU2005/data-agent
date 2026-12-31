import {homedir} from 'node:os';
import {join} from 'node:path';
export const rendererPython = () => process.env.DSH_PRESENTATION_PYTHON ?? join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'venvs/data-analysis-viz/bin/python');
