package higra.api.com.higra.web;

import java.nio.file.Path;
import java.time.LocalDate;
import java.util.UUID;
import java.nio.file.Files;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EquipmentRegistrationTests {
    @TempDir Path directory;

    private EquipmentController registry() {
        return new EquipmentController(directory.toString(), JsonMapper.builder().build());
    }

    @Test
    void persistsTwoPumpsOfTheSameModelAcrossRestarts() throws Exception {
        var server = registry();
        var input = new EquipmentController.Registration("Captação norte", "submersa", -19.4, -40.1);
        var first = server.create(input);
        var second = server.create(input);
        var restarted = registry();
        assertThat(first.id()).isNotEqualTo(second.id());
        assertThat(restarted.list()).hasSize(6);
        assertThat(restarted.detail(first.id())).isEqualTo(first);
        assertThat(first.exampleLocation()).isFalse();
        assertThat(first.latitude()).isEqualTo(-19.4);
        assertThat(first.image()).isEqualTo("/assets/submersa.svg");
    }

    @Test
    void editingMovesTheExistingPumpAndDeletionSurvivesRestart() throws Exception {
        var server = registry();
        var input = new EquipmentController.Registration("Poço norte", "submersa", -19.4, -40.1);
        var first = server.create(input);
        var other = server.create(input);
        var update = new EquipmentController.Registration("Captação sul", "anfibia", -20.1, -41.2);
        var edited = server.update(first.id(), update);
        assertThat(edited.id()).isEqualTo(first.id());
        assertThat(edited.name()).isEqualTo("Captação sul");
        assertThat(edited.latitude()).isEqualTo(-20.1);
        assertThat(edited.longitude()).isEqualTo(-41.2);
        assertThat(edited.image()).isEqualTo("/assets/anfibia.svg");
        assertThat(registry().detail(first.id())).isEqualTo(edited);
        var invalid = new EquipmentController.Registration("Captação sul", "anfibia", 101d, 0d);
        assertThatThrownBy(() -> server.update(first.id(), invalid)).isInstanceOf(ResponseStatusException.class);
        assertThat(server.detail(first.id())).isEqualTo(edited);
        server.delete(first.id());
        assertThatThrownBy(() -> registry().update(first.id(), input)).isInstanceOf(ResponseStatusException.class);
        assertThat(registry().list()).hasSize(5).contains(other);
    }

    @Test
    void examplePumpsCannotBeEditedOrDeleted() throws Exception {
        var server = registry();
        var input = new EquipmentController.Registration("Nova", "anfibia", 0d, 0d);
        for (var example : server.list()) {
            assertThatThrownBy(() -> server.update(example.id(), input)).hasMessageContaining("403");
            assertThatThrownBy(() -> server.delete(example.id())).hasMessageContaining("403");
        }
        assertThat(server.list()).hasSize(4);
    }

    @Test
    void maintenanceSurvivesRetryEditAndRestartOnALegacyPump() throws Exception {
        var server = registry();
        var registration = new EquipmentController.Registration("Poço", "submersa", -19d, -40d);
        var pump = server.create(registration);
        var file = directory.resolve(pump.id() + ".json");
        var mapper = JsonMapper.builder().build();
        var legacy = (tools.jackson.databind.node.ObjectNode) mapper.readTree(Files.readAllBytes(file));
        legacy.remove("maintenance");
        Files.write(file, mapper.writeValueAsBytes(legacy));
        assertThat(server.detail(pump.id()).maintenance()).isEmpty();
        var id = UUID.randomUUID();
        var today = LocalDate.now();
        var service = new EquipmentController.Service(today, "Inspeção do selo", today.plusDays(3));
        var saved = server.recordService(pump.id(), id, service);
        assertThat(server.recordService(pump.id(), id, service)).isEqualTo(saved);
        assertThat(server.update(pump.id(), registration).maintenance()).hasSize(1);
        assertThat(registry().detail(pump.id()).maintenance().getFirst().nextReview()).isEqualTo(today.plusDays(3));
        var invalid = new EquipmentController.Service(today, "Inspeção", today.minusDays(1));
        assertThatThrownBy(() -> server.recordService(pump.id(), UUID.randomUUID(), invalid)).hasMessageContaining("400");
        assertThatThrownBy(() -> server.recordService("anfibia", id, service)).hasMessageContaining("403");
    }

    @Test
    void rejectsIncompleteOrInvalidRegistrations() throws Exception {
        var server = registry();
        for (var input : new EquipmentController.Registration[] {
            new EquipmentController.Registration("  ", "anfibia", 0d, 0d),
            new EquipmentController.Registration("Teste", "desconhecida", 0d, 0d),
            new EquipmentController.Registration("Teste", "anfibia", null, 0d),
            new EquipmentController.Registration("Teste", "anfibia", 0d, 181d),
            new EquipmentController.Registration("Teste", "anfibia", Double.NaN, 0d)
        }) {
            assertThatThrownBy(() -> server.create(input)).isInstanceOf(ResponseStatusException.class);
        }
        assertThat(server.list()).hasSize(4);
    }
}

