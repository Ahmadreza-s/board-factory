function board_factory_simscape_reference
% The actual physical network uses a Simscape Electrical sensor and a passive RC load.
assert(~verLessThan('matlab', '25.1'), 'Simscape reference requires MATLAB R2025a or later.');
load_system('simulink');
load_system('nesl_utility');
load_system('fl_lib');
load_system('ee_lib');
model = "bf_electrical_reference";
new_system(model);
cleanup = onCleanup(@() close_system(model, 0)); %#ok<NASGU>
add_block("simulink/Sources/Step", model + "/Reference", ...
    "Time", "0.001", "Before", "0", "After", "1", "SampleTime", "0", ...
    "Position", [25 75 55 105]);
toPhysical = model + "/To volts";
add_block("nesl_utility/Simulink-PS Converter", toPhysical, ...
    "Unit", "V", "FilteringAndDerivatives", "zero", "Position", [85 75 120 105]);
source = model + "/Source";
add_block("fl_lib/Electrical/Electrical Sources/Controlled Voltage Source", source, ...
    "Position", [155 85 195 125]);
resistor = model + "/Resistor";
add_block("fl_lib/Electrical/Electrical Elements/Resistor", resistor, ...
    "R", "2000", "Position", [235 60 280 90]);
capacitor = model + "/Capacitor";
add_block("fl_lib/Electrical/Electrical Elements/Capacitor", capacitor, ...
    "c", "1e-6", "Position", [320 125 365 165]);
reference = model + "/Ground";
add_block("fl_lib/Electrical/Electrical Elements/Electrical Reference", reference, ...
    "Position", [155 185 190 210]);
solver = model + "/Solver";
add_block("nesl_utility/Solver Configuration", solver, "Position", [225 180 275 215]);
sensor = model + "/Voltage sensor";
add_block("ee_lib/Sensors & Transducers/Voltage Sensor", sensor, ...
    "Position", [375 60 410 100]);
fromPhysical = model + "/From volts";
add_block("nesl_utility/PS-Simulink Converter", fromPhysical, ...
    "Unit", "V", "Position", [440 60 475 90]);
add_block("simulink/Sinks/To Workspace", model + "/Output", ...
    "VariableName", "trace", "SaveFormat", "Timeseries", "Position", [505 60 575 90]);
add_line(model, "Reference/1", "To volts/1", "autorouting", "on");
simscape.addConnection(toPhysical, "output", source, "vT");
simscape.addConnection(source, "p", resistor, "p");
simscape.addConnection(resistor, "n", capacitor, "p");
simscape.addConnection(resistor, "n", sensor, "p");
simscape.addConnection(source, "n", reference, "V");
simscape.addConnection(source, "n", solver, "port");
simscape.addConnection(source, "n", capacitor, "n");
simscape.addConnection(source, "n", sensor, "n");
simscape.addConnection(sensor, "V", fromPhysical, "input");
add_line(model, "From volts/1", "Output/1", "autorouting", "on");
set_param(model, "StopTime", "0.016", "MaxStep", "0.0001", "Solver", "ode23t", ...
    "RelTol", "1e-7", "AbsTol", "1e-9", "ReturnWorkspaceOutputs", "on");
save_system(model, model + ".slx");
simulation = sim(model);
bf_write_matlab_trace(simulation.get('trace'));
end
