package higra.api.com.higra.web;

import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.*;

class BackupTests {
    @TempDir Path directory;
    private EquipmentController server(String folder) {
        return new EquipmentController(directory.resolve(folder).toString(), JsonMapper.builder().build());
    }

    @Test
    void restoresAcrossInstallationsAndPreservesExistingPumps() throws Exception {
        var source = server("origem");
        var target = server("destino");
        var registration = new EquipmentController.Registration("Captação", "submersa", -19.4, -40.1);
        var pump = source.create(registration);
        var date = LocalDate.now();
        var saved = source.recordService(pump.id(), UUID.randomUUID(),
            new EquipmentController.Service(date, "Inspeção", date.plusDays(10)));
        var json = JsonMapper.builder().build();
        var backup = json.readValue(json.writeValueAsBytes(source.exportBackup()), EquipmentController.Backup.class);
        var preview = target.preview(backup);
        assertThat(preview.newIds()).containsExactly(pump.id());
        assertThat(preview.services()).isEqualTo(1);
        assertThat(target.list()).hasSize(4);
        var request = new EquipmentController.Restore(backup, preview.newIds());
        assertThat(target.restore(request)).isEqualTo(preview);
        assertThat(server("destino").detail(pump.id())).isEqualTo(saved);
        target.update(pump.id(), new EquipmentController.Registration("Renomeada", "anfibia", 1d, 2d));
        assertThatThrownBy(() -> target.restore(request)).hasMessageContaining("409");
        assertThat(target.preview(backup).skipped()).isEqualTo(1);
        target.restore(new EquipmentController.Restore(backup, List.of()));
        assertThat(target.detail(pump.id()).name()).isEqualTo("Renomeada");
    }

    @Test
    void validatesTheWholeBackupBeforeAnyWrite() throws Exception {
        var registry = server("destino");
        var good = new EquipmentController.PumpBackup(UUID.randomUUID(),
            new EquipmentController.Registration("Bomba", "tga", 0d, 0d), List.of(), null);
        var bad = new EquipmentController.PumpBackup(UUID.randomUUID(),
            new EquipmentController.Registration("Bomba", "tga", null, null), List.of(), null);
        for (var backup : List.of(
                new EquipmentController.Backup("higra-cadastros", 1, List.of(good, bad)),
                new EquipmentController.Backup("higra-cadastros", 1, List.of(good, good)),
                new EquipmentController.Backup("higra-cadastros", 3, List.of(good)))) {
            assertThatThrownBy(() -> registry.restore(new EquipmentController.Restore(backup, List.of())))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400");
            assertThat(registry.list()).hasSize(4);
        }
    }
}

