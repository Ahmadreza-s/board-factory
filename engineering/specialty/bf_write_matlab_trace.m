function bf_write_matlab_trace(output)
% Export solver times and values with locale-independent SI units.
[time, indexes] = unique(output.Time(:), 'last');
values = output.Data(:);
trace = table(time, values(indexes), 'VariableNames', {'time_s', 'value'});
writetable(trace, 'native-trace.csv');
file = fopen('engine-version.txt', 'w');
assert(file >= 0, 'Unable to write the engine version.');
cleanup = onCleanup(@() fclose(file)); %#ok<NASGU>
fprintf(file, '%s\n', version);
products = ver;
for index = 1:numel(products)
    toolbox = products(index);
    if any(strcmp(toolbox.Name, {'Simulink', 'Simscape', 'Simscape Electrical'}))
        fprintf(file, '%s %s\n', toolbox.Name, toolbox.Version);
    end
end
end
