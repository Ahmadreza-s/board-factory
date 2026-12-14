function board_factory_simulink_reference
% Proportional control of a first-order low-voltage plant.
load_system('simulink');
model = 'bf_closed_loop_reference';
new_system(model);
cleanup = onCleanup(@() close_system(model, 0)); %#ok<NASGU>
add_block('simulink/Sources/Step', [model '/Reference'], ...
    'Time', '0.001', 'Before', '0', 'After', '1', 'SampleTime', '0', ...
    'Position', [30 70 60 100]);
add_block('simulink/Math Operations/Sum', [model '/Error'], ...
    'Inputs', '+-', 'Position', [100 70 130 100]);
add_block('simulink/Math Operations/Gain', [model '/Controller'], ...
    'Gain', '4', 'Position', [175 70 225 100]);
add_block('simulink/Continuous/Transfer Fcn', [model '/Plant'], ...
    'Numerator', '[1]', 'Denominator', '[0.01 1]', 'Position', [275 65 345 105]);
add_block('simulink/Sinks/To Workspace', [model '/Output'], ...
    'VariableName', 'trace', 'SaveFormat', 'Timeseries', 'Position', [400 70 480 100]);
add_line(model, 'Reference/1', 'Error/1');
add_line(model, 'Error/1', 'Controller/1');
add_line(model, 'Controller/1', 'Plant/1');
add_line(model, 'Plant/1', 'Output/1');
add_line(model, 'Plant/1', 'Error/2', 'autorouting', 'on');
set_param(model, 'StopTime', '0.016', 'MaxStep', '0.0001', 'Solver', 'ode45', ...
    'RelTol', '1e-7', 'AbsTol', '1e-9', 'ReturnWorkspaceOutputs', 'on');
save_system(model, [model '.slx']);
simulation = sim(model);
bf_write_matlab_trace(simulation.get('trace'));
end
